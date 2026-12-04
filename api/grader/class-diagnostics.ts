import {
  handleClassDiagnostics,
  runVercelHandler,
  type ServerLikeRequest,
  type ServerLikeResponse,
} from '../_lib/graderHandlers.js';

export default async function handler(req: ServerLikeRequest, res: ServerLikeResponse) {
  await runVercelHandler(req, res, handleClassDiagnostics);
}
