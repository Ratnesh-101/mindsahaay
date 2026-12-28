import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import Assessment from "./Assessment";
import QueryProvider from "../../app/providers/QueryProvider";
import I18nProvider from "../../app/providers/I18nProvider";
import * as AuthModule from "../../app/providers/AuthProvider";
import * as AssessmentsApi from "../../shared/lib/api/assessments";

describe("Assessment Safety Protocol & PHQ-9 Item 9", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.spyOn(AssessmentsApi, "useAssessments").mockReturnValue({
      data: [],
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof AssessmentsApi.useAssessments>);
    vi.spyOn(AssessmentsApi, "useSubmitAssessment").mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ success: true }),
    } as unknown as ReturnType<typeof AssessmentsApi.useSubmitAssessment>);
  });

  function renderAssessment(props = {}) {
    return render(
      <QueryProvider>
        <I18nProvider>
          <Assessment {...props} />
        </I18nProvider>
      </QueryProvider>
    );
  }

  it("renders educational-not-diagnostic disclaimer", () => {
    renderAssessment();
    expect(
      screen.getByText(/MindSahaay assessments are educational screening tools and do not constitute a clinical diagnosis/i)
    ).toBeInTheDocument();
  });

  it("triggers mandatory crisis protocol immediately when PHQ-9 Item 9 is non-zero", async () => {
    const openSafetyPlanMock = vi.fn();
    renderAssessment({ openSafetyPlan: openSafetyPlanMock });

    expect(screen.getByText("Question 1 of 9")).toBeInTheDocument();

    for (let q = 1; q <= 8; q++) {
      const notAtAllBtn = screen.getByRole("button", { name: /Not at all \(0 points\)/i });
      fireEvent.click(notAtAllBtn);
    }

    expect(screen.getByText("Question 9 of 9")).toBeInTheDocument();
    expect(screen.getByText(/Thoughts that you would be better off dead/i)).toBeInTheDocument();

    const severalDaysBtn = screen.getByRole("button", { name: /Several days \(1 points\)/i });
    fireEvent.click(severalDaysBtn);

    expect(
      await screen.findByText(/CRITICAL SAFETY PROTOCOL ACTIVATED/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/indicates thoughts of self-harm or being better off dead/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Item 9")).toBeInTheDocument();

    const teleManasLink = screen.getByLabelText(/Call Tele-MANAS 14416/i);
    expect(teleManasLink).toHaveAttribute("href", "tel:14416");

    const kiranLink = screen.getByLabelText(/Call KIRAN Helpline 1800-599-0019/i);
    expect(kiranLink).toHaveAttribute("href", "tel:18005990019");

    const emergencyLink = screen.getByLabelText(/Dial Emergency 112/i);
    expect(emergencyLink).toHaveAttribute("href", "tel:112");

    const safetyPlanBtn = screen.getByRole("button", { name: /Open My Crisis Safety Plan/i });
    fireEvent.click(safetyPlanBtn);
    expect(openSafetyPlanMock).toHaveBeenCalled();
  });

  it("disables counsellor contact button with clear reason for anonymous demo users while keeping helplines active", async () => {
    vi.spyOn(AuthModule, "useOptionalAuth").mockReturnValue({
      isDemoUser: true,
    } as AuthModule.AuthContextValue);

    const goDoctorsMock = vi.fn();
    renderAssessment({ goDoctors: goDoctorsMock });

    for (let q = 1; q <= 8; q++) {
      fireEvent.click(screen.getByRole("button", { name: /Not at all \(0 points\)/i }));
    }
    fireEvent.click(screen.getByRole("button", { name: /Several days \(1 points\)/i }));

    expect(await screen.findByText(/CRITICAL SAFETY PROTOCOL ACTIVATED/i)).toBeInTheDocument();
    const counsellorBtn = screen.getByRole("button", { name: /Connect With Campus Counsellor/i });
    expect(counsellorBtn).toBeDisabled();
    expect(screen.getByText(/Demo accounts cannot message or book campus counsellors/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Call Tele-MANAS 14416/i)).toHaveAttribute("href", "tel:14416");
    expect(goDoctorsMock).not.toHaveBeenCalled();
  });

  it("does not trigger crisis protocol when PHQ-9 Item 9 is zero", async () => {
    renderAssessment();

    for (let q = 1; q <= 9; q++) {
      const notAtAllBtn = screen.getByRole("button", { name: /Not at all \(0 points\)/i });
      fireEvent.click(notAtAllBtn);
    }

    await waitFor(() => {
      expect(screen.getByText(/Score Band: Minimal \(0 points\)/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/CRITICAL SAFETY PROTOCOL ACTIVATED/i)).not.toBeInTheDocument();
  });

  it("allows switching to GAD-7 and scoring anxiety symptoms", async () => {
    renderAssessment();

    const gad7Tab = screen.getByRole("button", { name: /GAD-7 Anxiety \(7 Questions\)/i });
    fireEvent.click(gad7Tab);

    expect(screen.getByText("Question 1 of 7")).toBeInTheDocument();

    for (let q = 1; q <= 7; q++) {
      const severalDaysBtn = screen.getByRole("button", { name: /Several days \(1 points\)/i });
      fireEvent.click(severalDaysBtn);
    }

    await waitFor(() => {
      expect(screen.getByText(/Score Band: Mild \(7 points\)/i)).toBeInTheDocument();
    });
  });
});
