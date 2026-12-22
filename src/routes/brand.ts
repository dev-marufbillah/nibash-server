import { Router } from "express";
import { brandConfig } from "../config/brand.js";

export const brandRouter = Router();

brandRouter.get("/", (_req, res) => {
  res.json({ brand: brandConfig });
});
