import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  handleSemanticEssay,
  handleProcessMath,
  handleOcrClean,
  handleScanCameraImage,
  handleClassDiagnostics,
  handleGasProxy,
} from './api/_lib/graderHandlers';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json({ limit: '15mb' }));

// API Routes (shared with Vercel Serverless Functions in /api/*)
app.post('/api/grader/semantic-essay', (req: Request, res: Response) => {
  void handleSemanticEssay(req, res);
});

app.post('/api/grader/process-math', (req: Request, res: Response) => {
  void handleProcessMath(req, res);
});

app.post('/api/grader/ocr-clean', (req: Request, res: Response) => {
  void handleOcrClean(req, res);
});

app.post('/api/grader/scan-camera-image', (req: Request, res: Response) => {
  void handleScanCameraImage(req, res);
});

app.post('/api/grader/class-diagnostics', (req: Request, res: Response) => {
  void handleClassDiagnostics(req, res);
});

app.post('/api/gas/proxy', (req: Request, res: Response) => {
  void handleGasProxy(req, res);
});

// Vite Middleware Mounting (Dev vs Prod)
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SmartGrader AI Engine Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
