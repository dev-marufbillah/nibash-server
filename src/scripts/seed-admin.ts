import { auth } from "../config/auth.js";
import { closeMongo, getDb } from "../config/mongodb.js";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
const name = process.env.ADMIN_NAME?.trim() || "Nibash Estates Admin";

if (!auth) {
  throw new Error("Authentication is not configured. Set MONGODB_URI and BETTER_AUTH_SECRET first.");
}
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error("ADMIN_EMAIL must be a valid email address.");
}
if (!password || password.length < 12) {
  throw new Error("ADMIN_PASSWORD must be at least 12 characters.");
}

const db = await getDb();
const existing = await db.collection("user").findOne({ email });
if (!existing) {
  await auth.api.signUpEmail({ body: { name, email, password } });
  await db.collection("user").updateOne(
    { email },
    { $set: { role: "admin", status: "active", emailVerified: true, updatedAt: new Date() } },
  );
  console.log(`Created admin user: ${email}`);
} else {
  await db.collection("user").updateOne(
    { email },
    { $set: { role: "admin", status: "active", emailVerified: true, updatedAt: new Date() } },
  );
  console.log(`Updated existing user to active admin: ${email}`);
}

await closeMongo();
