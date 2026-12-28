import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import MoodCheckIn from "./MoodCheckIn";
import QueryProvider from "../../app/providers/QueryProvider";
import I18nProvider from "../../app/providers/I18nProvider";
import * as MoodsApi from "../../shared/lib/api/moods";

describe("MoodCheckIn Component", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.spyOn(MoodsApi, "useMoods").mockReturnValue({
      data: [
        {
          id: "m1",
          mood: "Okay",
          score: 6,
          tags: ["Calm"],
          notes: "Baseline entry",
          created_at: new Date().toISOString(),
        },
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof MoodsApi.useMoods>);
    vi.spyOn(MoodsApi, "useAddMood").mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn().mockResolvedValue({ id: "m-new" }),
    } as unknown as ReturnType<typeof MoodsApi.useAddMood>);

    // Mock ResizeObserver for Recharts in JSDOM
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  function renderMoodCheckIn() {
    return render(
      <QueryProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={["/mood"]}>
            <MoodCheckIn />
          </MemoryRouter>
        </I18nProvider>
      </QueryProvider>
    );
  }

  it("renders 5-point mood scale, emotion tags, and notes textarea", () => {
    renderMoodCheckIn();

    expect(screen.getByText("How are you feeling today?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Rough/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Low/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Okay/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Good/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Great/i })).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Anxious" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Calm" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Private notes/i)).toBeInTheDocument();
  });

  it("triggers crisis support alert when crisis words are typed into notes", async () => {
    renderMoodCheckIn();

    const notesArea = screen.getByLabelText(/Private notes/i);
    fireEvent.change(notesArea, { target: { value: "i want to end my life right now" } });

    // FR-MOOD-05: System shall run crisis check on free-text mood notes
    expect(
      await screen.findByText(/Immediate Crisis Support Available/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/We noticed phrases of acute distress in your notes/i)
    ).toBeInTheDocument();

    // Verified one-tap helpline links
    const teleManas = screen.getByRole("link", { name: /Call Tele-MANAS \(14416\)/i });
    expect(teleManas).toHaveAttribute("href", "tel:14416");

    const kiran = screen.getByRole("link", { name: /Call KIRAN \(1800-599-0019\)/i });
    expect(kiran).toHaveAttribute("href", "tel:18005990019");

    const emergency = screen.getByRole("link", { name: /Emergency 112/i });
    expect(emergency).toHaveAttribute("href", "tel:112");
  });

  it("submits daily mood check-in and provides clinician suggestion", async () => {
    renderMoodCheckIn();

    // Select "Good"
    const goodBtn = screen.getByRole("button", { name: /Good/i });
    fireEvent.click(goodBtn);

    // Toggle "Grateful" tag
    const gratefulTag = screen.getByRole("button", { name: "Grateful" });
    fireEvent.click(gratefulTag);

    // Add note
    const notesArea = screen.getByLabelText(/Private notes/i);
    fireEvent.change(notesArea, { target: { value: "Finished my project presentation" } });

    // Submit
    const submitBtn = screen.getByRole("button", { name: /Log Daily Mood/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText(/Mood logged successfully!/i)).toBeInTheDocument();
    });

    // Clinician suggestion visible
    expect(screen.getByText(/Positive Momentum Reflection/i)).toBeInTheDocument();
  });

  it("toggles trend durations and displays accessible data table fallback", () => {
    renderMoodCheckIn();

    const thirtyDaysBtn = screen.getByRole("button", { name: "30 Days" });
    fireEvent.click(thirtyDaysBtn);
    expect(thirtyDaysBtn).toHaveClass("active");

    // Accessible table
    expect(screen.getByText(/View accessible data table alternative/i)).toBeInTheDocument();
  });

  it("raises crisis support alert for 'high' risk phrases (regression test for skipped high level)", async () => {
    renderMoodCheckIn();

    const notesArea = screen.getByLabelText(/Private notes/i);
    // "I want to die" evaluates to risk level "high" in lexicon.ts
    fireEvent.change(notesArea, { target: { value: "I want to die" } });

    expect(
      await screen.findByText(/Immediate Crisis Support Available/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Call Tele-MANAS \(14416\)/i })).toHaveAttribute("href", "tel:14416");
  });

  it("raises crisis support alert on submit for 'moderate', 'high', and 'imminent' risk levels", async () => {
    for (const phrase of [
      "I feel completely hopeless about everything",
      "I have been cutting myself",
      "I want to kill myself",
    ]) {
      const { unmount } = renderMoodCheckIn();
      const notesArea = screen.getByLabelText(/Private notes/i);
      fireEvent.change(notesArea, { target: { value: phrase } });
      expect(await screen.findByText(/Immediate Crisis Support Available/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Log Daily Mood/i }));
      expect(await screen.findByText(/MindSahaay detected acute distress keywords/i)).toBeInTheDocument();
      unmount();
    }
  });

  it("does not display CLINICIAN-REVIEWED label and opens real modal instead of alert()", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    renderMoodCheckIn();

    expect(screen.queryByText(/CLINICIAN-REVIEWED/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Rough/i }));
    fireEvent.click(screen.getByRole("button", { name: /Try 5-4-3-2-1 Sensory Reset/i }));

    expect(alertSpy).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog", { name: /5-4-3-2-1 grounding/i })).toBeInTheDocument();
  });

  it("never shows hardcoded demoMoods to signed-in users while loading or on error, and shows save error", async () => {
    vi.spyOn(MoodsApi, "useMoods").mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof MoodsApi.useMoods>);

    const { unmount } = renderMoodCheckIn();
    expect(screen.getByText(/Loading mood logs/i)).toBeInTheDocument();
    expect(screen.queryByText(/View accessible data table alternative/i)).not.toBeInTheDocument();
    unmount();

    vi.spyOn(MoodsApi, "useMoods").mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof MoodsApi.useMoods>);

    vi.spyOn(MoodsApi, "useAddMood").mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn().mockRejectedValue(new Error("Network failure")),
    } as unknown as ReturnType<typeof MoodsApi.useAddMood>);

    renderMoodCheckIn();
    expect(screen.getByText(/We could not load your mood history/i)).toBeInTheDocument();
    expect(screen.queryByText(/View accessible data table alternative/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Log Daily Mood/i }));
    expect(await screen.findByText(/We could not save your mood check-in/i)).toBeInTheDocument();
  });
});
