import { Router, type IRouter } from "express";
import healthRouter   from "./health.js";
import ktcRouter      from "./ktcValues.js";
import coverageRouter from "./ktcCoverage.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(ktcRouter);
router.use(coverageRouter);   // GET /api/ktc-coverage — debug only

export default router;
