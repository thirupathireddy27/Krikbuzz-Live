import { Router, type Response } from "express";
import type { InningsSummaryRepository } from "./innings-summary-repository.js";

export interface InningsSummaryRouteServices {
  repository: InningsSummaryRepository;
}

function sendValidationError(response: Response): void {
  response.status(400).json({
    error: {
      code: "VALIDATION_ERROR",
      message: "Innings number must be a positive integer."
    }
  });
}

export function createInningsSummaryRouter(
  services: InningsSummaryRouteServices
): Router {
  const router = Router();

  router.get(
    "/:id/innings/:innings/summary",
    async (request, response, next) => {
      const matchId = request.params.id;
      const inningsText = request.params.innings;
      const inningsNumber = Number(inningsText);
      if (
        typeof matchId !== "string" ||
        !/^\d+$/.test(inningsText) ||
        !Number.isSafeInteger(inningsNumber) ||
        inningsNumber < 1
      ) {
        sendValidationError(response);
        return;
      }

      try {
        const summary = await services.repository.get(matchId, inningsNumber);
        if (!summary) {
          response.status(404).json({
            error: {
              code: "INNINGS_SUMMARY_NOT_FOUND",
              message: "No innings summary is available."
            }
          });
          return;
        }
        response.json({
          summary: summary.summary,
          status: summary.status,
          inningsNumber: summary.inningsNumber,
          moments: summary.moments,
          topBatter: summary.topBatter,
          topBowler: summary.topBowler,
          verifiedFacts: summary.verifiedFacts,
          updatedAt: summary.updatedAt
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
