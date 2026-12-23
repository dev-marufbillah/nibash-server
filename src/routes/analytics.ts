import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../config/mongodb.js";
import { toPublicBooking } from "../lib/bookings.js";
import { toPublicTransaction } from "../lib/payments.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export const analyticsRouter = Router();
analyticsRouter.use(requireAuth, requireRole("admin"));

/**
 * GET /api/admin/analytics — aggregation-pipeline series for the admin
 * dashboard charts: bookings per manager, monthly revenue, booking and
 * payment status distributions, popular properties, and completed
 * bookings still awaiting payment.
 */
analyticsRouter.get("/", async (_req, res, next) => {
  try {
    const db = await getDb();
    const bookings = db.collection("bookings");
    const transactions = db.collection("transactions");

    const [
      perManagerRaw,
      monthlyRevenueRaw,
      bookingStatusRaw,
      paymentStatusRaw,
      popularRaw,
      awaitingDocs,
      paidRevenueRaw,
      totals,
    ] = await Promise.all([
      bookings
        .aggregate([
          {
            $group: {
              _id: "$managerId",
              count: { $sum: 1 },
              completed: {
                $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
              },
            },
          },
          { $sort: { count: -1 } },
          { $limit: 20 },
        ])
        .toArray(),
      transactions
        .aggregate([
          { $match: { status: "paid", paidAt: { $exists: true, $ne: null } } },
          {
            $group: {
              _id: { $dateToString: { format: "%Y-%m", date: "$paidAt" } },
              revenueBDT: { $sum: "$amountBDT" },
              payments: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: 24 },
        ])
        .toArray(),
      bookings
        .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }, { $sort: { count: -1 } }])
        .toArray(),
      bookings
        .aggregate([{ $group: { _id: "$paymentStatus", count: { $sum: 1 } } }, { $sort: { count: -1 } }])
        .toArray(),
      bookings
        .aggregate([
          {
            $group: {
              _id: "$propertySlug",
              propertyName: { $first: "$propertyName" },
              bookings: { $sum: 1 },
              completedBookings: {
                $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
              },
            },
          },
          { $sort: { bookings: -1 } },
          { $limit: 8 },
        ])
        .toArray(),
      bookings
        .find({ status: "completed", paymentStatus: { $in: ["unpaid", "failed"] } })
        .sort({ updatedAt: -1 })
        .limit(50)
        .toArray(),
      transactions
        .aggregate([
          { $match: { status: "paid" } },
          { $group: { _id: null, revenueBDT: { $sum: "$amountBDT" }, count: { $sum: 1 } } },
        ])
        .toArray(),
      Promise.all([
        bookings.countDocuments({}),
        transactions.countDocuments({}),
        transactions.countDocuments({ status: "paid" }),
      ]),
    ]);

    // Manager display names for the per-manager series.
    const managerIds = perManagerRaw
      .map((row) => String((row as Record<string, unknown>)._id ?? ""))
      .filter(Boolean);
    const managerObjectIds = managerIds
      .filter((id) => /^[a-f\d]{24}$/i.test(id))
      .map((id) => new ObjectId(id));
    const managerDocs =
      managerIds.length > 0
        ? await db
            .collection("user")
            .find({
              $or: [
                { _id: { $in: managerObjectIds } },
                { _id: { $in: managerIds } },
                { id: { $in: managerIds } },
              ],
            } as never)
            .toArray()
        : [];
    const managerNames = new Map<string, string>();
    for (const doc of managerDocs as Array<Record<string, unknown>>) {
      const rec = doc as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id : rec._id ? String(rec._id) : "";
      const name = typeof rec.name === "string" ? rec.name : "";
      if (id && name) managerNames.set(id, name);
    }

    const bookingsPerManager = (perManagerRaw as Array<Record<string, unknown>>).map((row) => {
      const managerId = String(row._id ?? "");
      return {
        managerId,
        managerName: managerId ? (managerNames.get(managerId) ?? "Manager") : "Unassigned",
        count: Number(row.count ?? 0),
        completed: Number(row.completed ?? 0),
      };
    });

    const monthlyRevenue = (monthlyRevenueRaw as Array<Record<string, unknown>>).map((row) => ({
      month: String(row._id ?? ""),
      revenueBDT: Number(row.revenueBDT ?? 0),
      payments: Number(row.payments ?? 0),
    }));

    const toDistribution = (rows: Array<Record<string, unknown>>) =>
      rows.map((row) => ({
        status: String(row._id ?? "unknown"),
        count: Number(row.count ?? 0),
      }));

    const popularProperties = (popularRaw as Array<Record<string, unknown>>).map((row) => ({
      propertySlug: String(row._id ?? ""),
      propertyName: String(row.propertyName ?? ""),
      bookings: Number(row.bookings ?? 0),
      completedBookings: Number(row.completedBookings ?? 0),
    }));

    const awaitingBookings = awaitingDocs.map((doc) =>
      toPublicBooking(doc as Record<string, unknown>),
    );
    const awaitingTotalBDT = awaitingBookings.reduce(
      (sum, b) => sum + b.reservationAmountBDT,
      0,
    );

    const paidTotals = (paidRevenueRaw[0] ?? {}) as Record<string, unknown>;
    const [totalBookings, totalTransactions] = totals;
    const totalManagers = await db.collection("user").countDocuments({ role: "manager" });
    const totalCompleted = await bookings.countDocuments({ status: "completed" });

    res.json({
      bookingsPerManager,
      monthlyRevenue,
      bookingStatusDistribution: toDistribution(
        bookingStatusRaw as Array<Record<string, unknown>>,
      ),
      paymentStatusDistribution: toDistribution(
        paymentStatusRaw as Array<Record<string, unknown>>,
      ),
      popularProperties,
      awaitingPayment: {
        count: awaitingBookings.length,
        totalBDT: awaitingTotalBDT,
        bookings: awaitingBookings,
      },
      totals: {
        bookings: totalBookings,
        transactions: totalTransactions,
        paidTransactions: Number(paidTotals.count ?? 0),
        revenueBDT: Number(paidTotals.revenueBDT ?? 0),
        managers: totalManagers,
        completedBookings: totalCompleted,
      },
      // Recent transactions for the admin transactions table.
      recentTransactions: (
        await transactions.find({}).sort({ createdAt: -1 }).limit(20).toArray()
      ).map((doc) => toPublicTransaction(doc as Record<string, unknown>)),
    });
  } catch (error) {
    next(error);
  }
});
