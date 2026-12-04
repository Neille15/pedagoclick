import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import healthRoutes from "./routes/health.routes.js";
import studentRoutes from "./routes/student.routes.js";
import authRoutes from "./routes/auth.routes.js";
import classRoutes from "./routes/class.routes.js";
import reportRoutes from "./routes/report.routes.js";
import analyticsRoutes from "./routes/analytics.routes.js";
import workspaceRoutes from "./routes/workspace.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import { handleApiError } from "./middleware/error.middleware.js";

const app = express();
const port = Number(process.env.PORT ?? 5000);
const host = process.env.HOST ?? "127.0.0.1";
const frontend = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

app.use(helmet());
app.use(cors({ origin: (origin, callback) => callback(null, origin === frontend) }));
app.use(express.json({ limit: "16kb" }));
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api", healthRoutes, studentRoutes, classRoutes, reportRoutes, analyticsRoutes, workspaceRoutes);

app.use((req, res) => res.status(404).json({ error: "Route not found." }));
app.use(handleApiError);

app.listen(port, host, () => console.log(`Server listening at http://${host}:${port}`));
