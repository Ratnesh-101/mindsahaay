import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { scoreAssessmentLocally, submitAssessment } from "./assessments";
import { AuthRequiredError, ValidationError } from "./errors";
import { supabase, FUNCTIONS_BASE_URL } from "../supabase";
import { testServer, mockSession } from "./testMocks";
import { MANDATORY_HELPLINES } from "../../../domain/risk/riskRouting";
import { scoreAssessment } from "../../../../supabase/functions/server/scoring";

beforeAll(() => testServer.listen());
afterEach(() => {
  testServer.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => testServer.close());

describe("assessments API module", () => {
  describe("scoreAssessmentLocally", () => {
    it("correctly scores PHQ-4 clinical bands", () => {
      // Normal band: score 0-2
      const normal = scoreAssessmentLocally("phq4", [0, 1, 0, 0]);
      expect(normal.severity).toBe("normal");
      expect(normal.total).toBe(1);

      // Mild band: score 3-5
      const mild = scoreAssessmentLocally("phq4", [1, 2, 1, 0]);
      expect(mild.severity).toBe("mild");
      expect(mild.total).toBe(4);

      // Moderate band: score 6-8
      const moderate = scoreAssessmentLocally("phq4", [2, 2, 2, 1]);
      expect(moderate.severity).toBe("moderate");
      expect(moderate.total).toBe(7);

      // Severe band: score 9-12
      const severe = scoreAssessmentLocally("phq4", [3, 3, 2, 2]);
      expect(severe.severity).toBe("severe");
      expect(severe.total).toBe(10);
    });

    it("activates crisis protocol when PHQ-9 Item 9 is non-zero (safety rule)", () => {
      // Item 9 has score of 1 (thoughts of being better off dead)
      const phq9WithSuicidalIdeation = scoreAssessmentLocally("phq9", [1, 1, 1, 1, 1, 1, 1, 1, 1]);
      expect(phq9WithSuicidalIdeation.item9_flag).toBe(true);
      expect(phq9WithSuicidalIdeation.crisis).toBe(true);
      expect(phq9WithSuicidalIdeation.crisisProtocol).toBeDefined();
      expect(phq9WithSuicidalIdeation.crisisProtocol?.helplines.teleManas).toBe("14416");
      expect(phq9WithSuicidalIdeation.crisisProtocol?.helplines.kiran).toBe("1800-599-0019");
      expect(phq9WithSuicidalIdeation.crisisProtocol?.helplines.emergency).toBe("112");

      // Verify helpline numbers match mandatory standards
      expect(MANDATORY_HELPLINES.some((h) => h.number === "14416")).toBe(true);
      expect(MANDATORY_HELPLINES.some((h) => h.number === "1800-599-0019")).toBe(true);
    });

    it("does not activate crisis protocol when PHQ-9 Item 9 is zero", () => {
      const phq9WithoutCrisis = scoreAssessmentLocally("phq9", [1, 1, 1, 1, 1, 1, 1, 1, 0]);
      expect(phq9WithoutCrisis.item9_flag).toBe(false);
      expect(phq9WithoutCrisis.crisis).toBe(false);
      expect(phq9WithoutCrisis.crisisProtocol).toBeUndefined();
    });

    it("rejects invalid question counts or scores outside 0-3", () => {
      // 3 items instead of 4 for PHQ-4
      expect(() => scoreAssessmentLocally("phq4", [1, 2, 1])).toThrow(ValidationError);

      // Item score 4 exceeds max 3
      expect(() => scoreAssessmentLocally("phq4", [4, 0, 1, 0])).toThrow(ValidationError);
    });

    it("client and server agree across every boundary score of PHQ-4, PHQ-9, and GAD-7", () => {
      const buildAnswers = (length: number, targetTotal: number, lastItemValue?: number): number[] => {
        const arr = new Array<number>(length).fill(0);
        let remaining = targetTotal;
        if (lastItemValue !== undefined) {
          arr[length - 1] = lastItemValue;
          remaining -= lastItemValue;
        }
        const limit = lastItemValue !== undefined ? length - 1 : length;
        for (let i = 0; i < limit && remaining > 0; i++) {
          const add = Math.min(3, remaining);
          arr[i] = add;
          remaining -= add;
        }
        return arr;
      };

      // PHQ-4: every total 0..12 including cutoffs 0, 2, 3, 5, 6, 8, 9, 12
      for (let total = 0; total <= 12; total++) {
        const answers = buildAnswers(4, total);
        const client = scoreAssessmentLocally("phq4", answers);
        const server = scoreAssessment("phq4", answers);
        expect(client.total).toBe(server.total);
        expect(client.severity).toBe(server.severity);
      }
      expect(scoreAssessment("phq4", buildAnswers(4, 2)).severity).toBe("normal");
      expect(scoreAssessment("phq4", buildAnswers(4, 3)).severity).toBe("mild");
      expect(scoreAssessment("phq4", buildAnswers(4, 5)).severity).toBe("mild");
      expect(scoreAssessment("phq4", buildAnswers(4, 6)).severity).toBe("moderate");
      expect(scoreAssessment("phq4", buildAnswers(4, 8)).severity).toBe("moderate");
      expect(scoreAssessment("phq4", buildAnswers(4, 9)).severity).toBe("severe");

      // PHQ-9: every total 0..27 (with item9=0 up to 24, and item9=1..3 for 1..27) including cutoffs 0,4,5,9,10,14,15,19,20,27
      for (let total = 0; total <= 24; total++) {
        const answers = buildAnswers(9, total, 0);
        const client = scoreAssessmentLocally("phq9", answers);
        const server = scoreAssessment("phq9", answers);
        expect(client.total).toBe(server.total);
        expect(client.severity).toBe(server.severity);
        expect(client.item9_flag).toBe(false);
        expect(server.item9_flag).toBe(false);
      }
      for (let total = 1; total <= 27; total++) {
        const item9 = total >= 25 ? total - 24 : 1;
        const answers = buildAnswers(9, total, item9);
        const client = scoreAssessmentLocally("phq9", answers);
        const server = scoreAssessment("phq9", answers);
        expect(client.total).toBe(server.total);
        expect(client.severity).toBe(server.severity);
        expect(client.item9_flag).toBe(true);
        expect(server.item9_flag).toBe(true);
        expect(client.crisis).toBe(server.crisis);
      }
      expect(scoreAssessment("phq9", buildAnswers(9, 4, 0)).severity).toBe("minimal");
      expect(scoreAssessment("phq9", buildAnswers(9, 5, 0)).severity).toBe("mild");
      expect(scoreAssessment("phq9", buildAnswers(9, 9, 0)).severity).toBe("mild");
      expect(scoreAssessment("phq9", buildAnswers(9, 10, 0)).severity).toBe("moderate");
      expect(scoreAssessment("phq9", buildAnswers(9, 14, 0)).severity).toBe("moderate");
      expect(scoreAssessment("phq9", buildAnswers(9, 15, 0)).severity).toBe("moderately severe");
      expect(scoreAssessment("phq9", buildAnswers(9, 19, 0)).severity).toBe("moderately severe");
      expect(scoreAssessment("phq9", buildAnswers(9, 20, 0)).severity).toBe("severe");

      // GAD-7: every total 0..21 including cutoffs 0,4,5,9,10,14,15,21
      for (let total = 0; total <= 21; total++) {
        const answers = buildAnswers(7, total);
        const client = scoreAssessmentLocally("gad7", answers);
        const server = scoreAssessment("gad7", answers);
        expect(client.total).toBe(server.total);
        expect(client.severity).toBe(server.severity);
      }
      expect(scoreAssessment("gad7", buildAnswers(7, 4)).severity).toBe("minimal");
      expect(scoreAssessment("gad7", buildAnswers(7, 5)).severity).toBe("mild");
      expect(scoreAssessment("gad7", buildAnswers(7, 9)).severity).toBe("mild");
      expect(scoreAssessment("gad7", buildAnswers(7, 10)).severity).toBe("moderate");
      expect(scoreAssessment("gad7", buildAnswers(7, 14)).severity).toBe("moderate");
      expect(scoreAssessment("gad7", buildAnswers(7, 15)).severity).toBe("severe");
    });
  });

  describe("submitAssessment", () => {
    it("throws AuthRequiredError if student session is missing", async () => {
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: null },
        error: null,
      });

      await expect(
        submitAssessment({ instrument: "phq4", answers: [0, 1, 1, 0] }),
      ).rejects.toThrow(AuthRequiredError);
    });

    it("submits assessment to edge function and validates response", async () => {
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: mockSession },
        error: null,
      });

      const res = await submitAssessment({
        instrument: "phq4",
        answers: [1, 2, 1, 1],
      });

      expect(res.success).toBe(true);
      expect(res.assessment).toBeDefined();
      expect(res.assessment.instrument).toBe("phq4");
      expect(res.assessment.total).toBe(5);
    });

    it("guarantees crisis flag when submitting PHQ-9 with non-zero Item 9", async () => {
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: mockSession },
        error: null,
      });

      const res = await submitAssessment({
        instrument: "phq9",
        answers: [1, 1, 1, 1, 1, 1, 1, 1, 2],
      });

      expect(res.assessment.item9_flag).toBe(true);
      expect(res.assessment.crisis).toBe(true);
      expect(res.assessment.crisisProtocol?.helplines.teleManas).toBe("14416");
    });

    it("rejects server assessment responses with mismatched severity or missing completed_at", async () => {
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: mockSession },
        error: null,
      });

      testServer.use(
        http.post(`${FUNCTIONS_BASE_URL}/assessments`, () =>
          HttpResponse.json({
            success: true,
            assessment: {
              id: "bad-1",
              instrument: "phq4",
              total: 1,
              severity: "Minimal or None",
              item9_flag: false,
              crisis: false,
              completedAt: new Date().toISOString(),
            },
          }),
        ),
      );

      await expect(submitAssessment({ instrument: "phq4", answers: [0, 1, 0, 0] })).rejects.toThrow(
        ValidationError,
      );
    });
  });
});
