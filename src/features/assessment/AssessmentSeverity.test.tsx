import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import Assessment, { normalizeSeverityBand, type CanonicalSeverity } from "./Assessment";
import QueryProvider from "../../app/providers/QueryProvider";
import I18nProvider from "../../app/providers/I18nProvider";
import * as AssessmentsApi from "../../shared/lib/api/assessments";

describe("normalizeSeverityBand across PHQ-4, PHQ-9, and GAD-7 labels", () => {
  const cases: Array<{ instrument: string; label: string; expected: CanonicalSeverity }> = [
    // PHQ-4 labels (domain lowercase & server Title Case)
    { instrument: "PHQ-4", label: "normal", expected: "normal" },
    { instrument: "PHQ-4", label: "Normal", expected: "normal" },
    { instrument: "PHQ-4", label: "NORMAL", expected: "normal" },
    { instrument: "PHQ-4", label: "mild", expected: "mild" },
    { instrument: "PHQ-4", label: "Mild", expected: "mild" },
    { instrument: "PHQ-4", label: "moderate", expected: "moderate" },
    { instrument: "PHQ-4", label: "Moderate", expected: "moderate" },
    { instrument: "PHQ-4", label: "severe", expected: "severe" },
    { instrument: "PHQ-4", label: "Severe", expected: "severe" },

    // PHQ-9 labels (domain lowercase & server descriptive/Title Case)
    { instrument: "PHQ-9", label: "minimal", expected: "minimal" },
    { instrument: "PHQ-9", label: "Minimal or None", expected: "minimal" },
    { instrument: "PHQ-9", label: "minimal or none", expected: "minimal" },
    { instrument: "PHQ-9", label: "Minimal depression", expected: "minimal" },
    { instrument: "PHQ-9", label: "Mild", expected: "mild" },
    { instrument: "PHQ-9", label: "Moderate", expected: "moderate" },
    { instrument: "PHQ-9", label: "moderately severe", expected: "moderately severe" },
    { instrument: "PHQ-9", label: "Moderately Severe", expected: "moderately severe" },
    { instrument: "PHQ-9", label: "MODERATELY-SEVERE", expected: "moderately severe" },
    { instrument: "PHQ-9", label: "Moderately severe depression", expected: "moderately severe" },
    { instrument: "PHQ-9", label: "Severe", expected: "severe" },
    { instrument: "PHQ-9", label: "SEVERE", expected: "severe" },

    // GAD-7 labels (domain lowercase & server "<Band> anxiety")
    { instrument: "GAD-7", label: "Minimal anxiety", expected: "minimal" },
    { instrument: "GAD-7", label: "MINIMAL ANXIETY", expected: "minimal" },
    { instrument: "GAD-7", label: "Mild anxiety", expected: "mild" },
    { instrument: "GAD-7", label: "Moderate anxiety", expected: "moderate" },
    { instrument: "GAD-7", label: "Severe anxiety", expected: "severe" },
  ];

  it.each(cases)(
    "normalizes $instrument severity '$label' -> '$expected'",
    ({ label, expected }) => {
      expect(normalizeSeverityBand(label)).toBe(expected);
    }
  );
});

describe("Assessment component severity normalization", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AssessmentsApi, "useAssessments").mockReturnValue({
      data: [],
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof AssessmentsApi.useAssessments>);
  });

  function renderAssessment(goDoctors = vi.fn()) {
    return render(
      <QueryProvider>
        <I18nProvider>
          <Assessment goDoctors={goDoctors} />
        </I18nProvider>
      </QueryProvider>
    );
  }

  function completeInstrument(
    instrument: "phq4" | "phq9" | "gad7",
    scores: number[]
  ) {
    const tabMatcher =
      instrument === "phq4"
        ? /PHQ-4 Brief/i
        : instrument === "gad7"
          ? /GAD-7 Anxiety/i
          : /PHQ-9 Depression/i;
    fireEvent.click(screen.getByRole("button", { name: tabMatcher }));
    const labelByScore = [
      /Not at all \(0 points\)/i,
      /Several days \(1 points\)/i,
      /More than half the days \(2 points\)/i,
      /Nearly every day \(3 points\)/i,
    ];
    for (const s of scores) {
      fireEvent.click(screen.getByRole("button", { name: labelByScore[s] }));
    }
  }

  const componentCases: Array<{
    instrument: "phq4" | "phq9" | "gad7";
    answers: number[];
    serverSeverity: string;
    expectedBandHeading: RegExp;
    expectModerateOrHigher: boolean;
    expectedGuidance: RegExp;
  }> = [
    // PHQ-4 all 4 bands
    {
      instrument: "phq4",
      answers: [0, 0, 0, 0],
      serverSeverity: "Normal",
      expectedBandHeading: /Score Band: Normal/i,
      expectModerateOrHigher: false,
      expectedGuidance: /manageable, minimal range/i,
    },
    {
      instrument: "phq4",
      answers: [1, 1, 1, 0],
      serverSeverity: "Mild",
      expectedBandHeading: /Score Band: Mild/i,
      expectModerateOrHigher: false,
      expectedGuidance: /indicate mild symptoms/i,
    },
    {
      instrument: "phq4",
      answers: [2, 2, 1, 1],
      serverSeverity: "Moderate",
      expectedBandHeading: /Score Band: Moderate/i,
      expectModerateOrHigher: true,
      expectedGuidance: /moderate or significant signs of distress/i,
    },
    {
      instrument: "phq4",
      answers: [3, 3, 2, 2],
      serverSeverity: "Severe",
      expectedBandHeading: /Score Band: Severe/i,
      expectModerateOrHigher: true,
      expectedGuidance: /moderate or significant signs of distress/i,
    },
    // PHQ-9 all 5 bands (item 9 = 0 so score summary renders)
    {
      instrument: "phq9",
      answers: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      serverSeverity: "Minimal or None",
      expectedBandHeading: /Score Band: Minimal/i,
      expectModerateOrHigher: false,
      expectedGuidance: /manageable, minimal range/i,
    },
    {
      instrument: "phq9",
      answers: [1, 1, 1, 1, 1, 0, 0, 0, 0],
      serverSeverity: "Mild",
      expectedBandHeading: /Score Band: Mild/i,
      expectModerateOrHigher: false,
      expectedGuidance: /indicate mild symptoms/i,
    },
    {
      instrument: "phq9",
      answers: [2, 2, 2, 2, 2, 0, 0, 0, 0],
      serverSeverity: "Moderate",
      expectedBandHeading: /Score Band: Moderate/i,
      expectModerateOrHigher: true,
      expectedGuidance: /moderate or significant signs of distress/i,
    },
    {
      instrument: "phq9",
      answers: [2, 2, 2, 2, 2, 2, 2, 1, 0],
      serverSeverity: "Moderately Severe",
      expectedBandHeading: /Score Band: Moderately severe/i,
      expectModerateOrHigher: true,
      expectedGuidance: /moderate or significant signs of distress/i,
    },
    {
      instrument: "phq9",
      answers: [3, 3, 3, 3, 3, 3, 2, 0, 0],
      serverSeverity: "Severe",
      expectedBandHeading: /Score Band: Severe/i,
      expectModerateOrHigher: true,
      expectedGuidance: /moderate or significant signs of distress/i,
    },
    // GAD-7 all 4 bands
    {
      instrument: "gad7",
      answers: [0, 0, 0, 0, 0, 0, 0],
      serverSeverity: "Minimal anxiety",
      expectedBandHeading: /Score Band: Minimal/i,
      expectModerateOrHigher: false,
      expectedGuidance: /manageable, minimal range/i,
    },
    {
      instrument: "gad7",
      answers: [1, 1, 1, 1, 1, 0, 0],
      serverSeverity: "Mild anxiety",
      expectedBandHeading: /Score Band: Mild/i,
      expectModerateOrHigher: false,
      expectedGuidance: /indicate mild symptoms/i,
    },
    {
      instrument: "gad7",
      answers: [2, 2, 2, 2, 2, 0, 0],
      serverSeverity: "Moderate anxiety",
      expectedBandHeading: /Score Band: Moderate/i,
      expectModerateOrHigher: true,
      expectedGuidance: /moderate or significant signs of distress/i,
    },
    {
      instrument: "gad7",
      answers: [3, 3, 3, 3, 3, 0, 0],
      serverSeverity: "Severe anxiety",
      expectedBandHeading: /Score Band: Severe/i,
      expectModerateOrHigher: true,
      expectedGuidance: /moderate or significant signs of distress/i,
    },
  ];

  it.each(componentCases)(
    "handles server severity '$serverSeverity' for $instrument",
    async ({
      instrument,
      answers,
      serverSeverity,
      expectedBandHeading,
      expectModerateOrHigher,
      expectedGuidance,
    }) => {
      vi.spyOn(AssessmentsApi, "useSubmitAssessment").mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue({
          success: true,
          assessment: {
            id: "a-1",
            instrument,
            answers,
            total: answers.reduce((a, b) => a + b, 0),
            severity: serverSeverity,
            item9_flag: false,
            crisis: false,
          },
        }),
      } as unknown as ReturnType<typeof AssessmentsApi.useSubmitAssessment>);

      renderAssessment();
      completeInstrument(instrument, answers);

      await waitFor(() => {
        expect(screen.getByText(expectedBandHeading)).toBeInTheDocument();
      });
      expect(screen.getByText(expectedGuidance)).toBeInTheDocument();

      const bookBtn = screen.queryByRole("button", { name: /Book Campus Counsellor/i });
      if (expectModerateOrHigher) {
        expect(bookBtn).toBeInTheDocument();
      } else {
        expect(bookBtn).not.toBeInTheDocument();
      }
    }
  );

  it("normalizes mixed-casing severity labels in past screenings history", () => {
    vi.spyOn(AssessmentsApi, "useSubmitAssessment").mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ success: true }),
    } as unknown as ReturnType<typeof AssessmentsApi.useSubmitAssessment>);

    vi.spyOn(AssessmentsApi, "useAssessments").mockReturnValue({
      data: [
        {
          id: "h-1",
          instrument: "phq9",
          answers: new Array(9).fill(0),
          total: 16,
          severity: "Moderately Severe",
          item9_flag: false,
          crisis: false,
          created_at: "2026-01-01T00:00:00Z",
        },
        {
          id: "h-2",
          instrument: "gad7",
          answers: new Array(7).fill(0),
          total: 2,
          severity: "Minimal anxiety",
          item9_flag: false,
          crisis: false,
          created_at: "2026-01-02T00:00:00Z",
        },
      ],
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof AssessmentsApi.useAssessments>);

    renderAssessment();

    expect(screen.getByText(/PHQ9 · Score 16 \(Moderately severe\)/)).toBeInTheDocument();
    expect(screen.getByText(/GAD7 · Score 2 \(Minimal\)/)).toBeInTheDocument();
  });
});
