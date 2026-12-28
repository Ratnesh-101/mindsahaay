import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PrivacyModal from "./PrivacyModal";
import * as AccountApi from "../../shared/lib/api/account";

describe("PrivacyModal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("surfaces export failures via role=alert without calling window.alert", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(AccountApi, "exportStudentData").mockRejectedValueOnce(new Error("offline"));

    render(<PrivacyModal studentId="student-1" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Download My Wellness Archive/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Export failed/i);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("uses inline confirmation for account erasure and surfaces failures via role=alert", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockImplementation(() => true);
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const deleteSpy = vi
      .spyOn(AccountApi, "deleteStudentAccount")
      .mockRejectedValueOnce(new Error("server error"));

    render(<PrivacyModal studentId="student-1" onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /Permanently Erase All My Data/i }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(deleteSpy).not.toHaveBeenCalled();

    // Cancel aborts without calling deleteStudentAccount
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(deleteSpy).not.toHaveBeenCalled();

    // Re-open confirmation and confirm
    fireEvent.click(screen.getByRole("button", { name: /Permanently Erase All My Data/i }));
    fireEvent.click(screen.getByRole("button", { name: /Yes, permanently erase/i }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Deletion failed/i);
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
