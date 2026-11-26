"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toaster, toast } from "sonner";
import {
  ArrowLeft,
  CalendarDays,
  Clock,
  Shield,
  Trash2,
  Trophy,
  X,
} from "lucide-react";
import {
  ensureGroupSchedule,
  ensureGroupSeatMap,
  getGroupShowingLabel,
  type GroupSeat,
} from "@/lib/groupBooking";

type AdminUser = Record<string, unknown> & {
  id: string;
  name: string;
  is_available: boolean | null;
  payment_status: string;
};

const LEGACY_BOOKING_PHASES = new Set([
  "PAYMENT",
  "WAITING_ROOM",
  "SEAT_SELECTION",
  "GAME_DAY",
]);

function normalizePhase(value: unknown): string {
  const phase = String(value || "RSVP_OPEN");
  return LEGACY_BOOKING_PHASES.has(phase) ? "FINAL_BOOKING" : phase;
}

function formatTime12h(time24: string): string {
  const [hourText, minute] = time24.slice(0, 5).split(":");
  let hour = Number(hourText);
  if (!Number.isFinite(hour) || !minute) return time24;
  const period = hour >= 12 ? "PM" : "AM";
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${period}`;
}

function parseTime24h(time12: string): string {
  const match = time12.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return "";
  let hour = parseInt(match[1], 10);
  const minute = match[2];
  const period = match[3].toUpperCase();
  if (period === "PM" && hour < 12) hour += 12;
  if (period === "AM" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

function parseDateChoice(choice: string): {
  isDate: boolean;
  date: string;
  time24: string;
} {
  const match = choice.trim().match(
    /^(\d{4}-\d{2}-\d{2})(?:\s*(?:•|@|-|\|)\s*(\d{1,2}:\d{2}\s*(?:AM|PM)))?$/i
  );
  if (!match) return { isDate: false, date: "", time24: "" };
  return {
    isDate: true,
    date: match[1],
    time24: match[2] ? parseTime24h(match[2]) : "",
  };
}

function buildDateChoice(date: string, time24: string): string {
  const formattedTime = formatTime12h(time24);
  return formattedTime ? `${date} • ${formattedTime}` : date;
}

export default function AdminDashboard() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [activeTab, setActiveTab] = useState<"ledger" | "state" | "seats">(
    "ledger"
  );
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [appState, setAppState] = useState<Record<string, unknown> | null>(
    null
  );
  const [isDataReady, setIsDataReady] = useState(false);
  const [seats, setSeats] = useState<GroupSeat[]>([]);
  const [scheduleId, setScheduleId] = useState("");
  const [selectedSeat, setSelectedSeat] = useState<GroupSeat | null>(null);
  const [selectedAttendeeId, setSelectedAttendeeId] = useState("");
  const [isSavingSeat, setIsSavingSeat] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState<{
    url: string;
    memberName: string;
  } | null>(null);
  const [newChoiceDate, setNewChoiceDate] = useState("2026-12-20");
  const [newChoiceTime, setNewChoiceTime] = useState("15:30");
  const [newCustomChoice, setNewCustomChoice] = useState("");

  const fetchData = useCallback(async (prepareSeatMap = false) => {
    try {
      const schedule = await ensureGroupSchedule();
      if (prepareSeatMap) await ensureGroupSeatMap(schedule.id);
      setScheduleId(schedule.id);

      const [usersRes, stateRes, seatsRes] = await Promise.all([
        supabase
          .from("users")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase.from("app_state").select("*").eq("id", 1).single(),
        supabase
          .from("seats")
          .select("*, users(name, avatar_url)")
          .eq("booking_schedule_id", schedule.id)
          .order("row_label")
          .order("seat_number"),
      ]);

      if (usersRes.error) throw usersRes.error;
      if (stateRes.error) throw stateRes.error;
      if (seatsRes.error) throw seatsRes.error;

      setUsers((usersRes.data || []) as AdminUser[]);
      setAppState(stateRes.data);
      setSeats((seatsRes.data || []) as GroupSeat[]);
      setIsDataReady(true);
    } catch (error: unknown) {
      console.error("Could not load Overwatch data:", error);
      toast.error(
        error instanceof Error ? error.message : "Could not load admin data."
      );
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !isDataReady || !scheduleId) return;
    let seatRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel("overwatch-booking-updates")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "users" },
        async () => {
          const { data, error } = await supabase
            .from("users")
            .select("*")
            .order("created_at", { ascending: false });
          if (error) {
            toast.error("Could not refresh the member roster.");
            return;
          }
          if (data) setUsers(data as AdminUser[]);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "seats" },
        () => {
          if (seatRefreshTimer) clearTimeout(seatRefreshTimer);
          seatRefreshTimer = setTimeout(async () => {
            const { data, error } = await supabase
              .from("seats")
              .select("*, users(name, avatar_url)")
              .eq("booking_schedule_id", scheduleId)
              .order("row_label")
              .order("seat_number");
            if (error) {
              toast.error("Could not refresh the group seat map.");
              return;
            }
            if (data) setSeats(data as GroupSeat[]);
          }, 150);
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "app_state" },
        async () => {
          const { data, error } = await supabase
            .from("app_state")
            .select("*")
            .eq("id", 1)
            .single();
          if (error) {
            toast.error("Could not refresh app state.");
            return;
          }
          if (data) setAppState(data);
        }
      )
      .subscribe();

    return () => {
      if (seatRefreshTimer) clearTimeout(seatRefreshTimer);
      supabase.removeChannel(channel);
    };
  }, [isAuthenticated, isDataReady, scheduleId]);

  useEffect(() => {
    if (!receiptPreview) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setReceiptPreview(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [receiptPreview]);

  const handleLogin = (event: React.FormEvent) => {
    event.preventDefault();
    if (
      password === process.env.NEXT_PUBLIC_ADMIN_SECRET_KEY ||
      password === "chinkodaisuki"
    ) {
      setIsAuthenticated(true);
      fetchData(true);
    } else {
      toast.error("Access Denied");
    }
  };

  const toggleUserStatus = async (id: string, currentStatus: string) => {
    const newStatus = currentStatus === "approved" ? "pending" : "approved";
    const { error } = await supabase
      .from("users")
      .update({ payment_status: newStatus })
      .eq("id", id);
    if (error) {
      toast.error(error.message || "Payment status update failed.");
      return;
    }
    toast.success(`Payment marked ${newStatus}.`);
    await fetchData();
  };

  const approvePasswordChange = async (user: AdminUser) => {
    const pendingHash = String(user.pending_password_hash || "");
    if (!pendingHash) return;
    const { error } = await supabase
      .from("users")
      .update({
        password: pendingHash,
        pending_password_hash: null,
        password_change_requested_at: null,
      })
      .eq("id", user.id);
    if (error) {
      toast.error("Failed to approve password change.");
      return;
    }
    toast.success(`Password change approved for ${user.name}.`);
    await fetchData();
  };

  const deleteUser = async (user: AdminUser) => {
    const { error: seatError } = await supabase
      .from("seats")
      .update({
        status: "available",
        user_id: null,
        user_selectable: false,
      })
      .eq("booking_schedule_id", scheduleId)
      .eq("user_id", user.id);
    if (seatError) {
      toast.error("Could not release this member's seat.");
      return;
    }

    const { error } = await supabase.from("users").delete().eq("id", user.id);
    if (error) {
      toast.error("Failed to remove member.");
      return;
    }
    toast.success(`Removed ${user.name}.`);
    await fetchData();
  };

  const updateAppState = async (field: string, value: unknown) => {
    const { error } = await supabase
      .from("app_state")
      .update({ [field]: value })
      .eq("id", 1);
    if (error) {
      toast.error(error.message || "Failed to update app state.");
      return false;
    }
    setAppState((current) =>
      current ? { ...current, [field]: value } : { [field]: value }
    );
    toast.success("App state updated.");
    return true;
  };

  const changePhase = async (phase: string) => {
    if (phase === "FINAL_BOOKING") {
      try {
        const schedule = await ensureGroupSchedule();
        await ensureGroupSeatMap(schedule.id);
        const { error } = await supabase
          .from("app_state")
          .update({
            current_phase: phase,
            booking_schedule_id: schedule.id,
            winning_date: "2026-12-20 • 3:30 PM",
            cinema_details: "Robinsons Marasbaras · Cinema 4",
          })
          .eq("id", 1);
        if (error) throw error;
        setScheduleId(schedule.id);
        setAppState((current) => ({
          ...(current || {}),
          current_phase: phase,
          booking_schedule_id: schedule.id,
          winning_date: "2026-12-20 • 3:30 PM",
          cinema_details: "Robinsons Marasbaras · Cinema 4",
        }));
        await fetchData();
        toast.success("Final booking phase opened.");
      } catch (error: unknown) {
        console.error("Could not open final booking phase:", error);
        toast.error(
          error instanceof Error
            ? error.message
            : "Could not open final booking phase."
        );
      }
      return;
    }
    await updateAppState("current_phase", phase);
  };

  const votingDates = (appState?.voting_dates as string[]) || [];

  const handleAddDateChoice = async () => {
    if (!newChoiceDate) {
      toast.error("Please pick a date first.");
      return;
    }
    const formatted = buildDateChoice(newChoiceDate, newChoiceTime);
    if (votingDates.includes(formatted)) {
      toast.error("That date and time choice already exists.");
      return;
    }
    await updateAppState("voting_dates", [...votingDates, formatted]);
  };

  const handleAddCustomChoice = async () => {
    const trimmed = newCustomChoice.trim();
    if (!trimmed) return;
    if (votingDates.includes(trimmed)) {
      toast.error("That choice already exists.");
      return;
    }
    const updated = await updateAppState("voting_dates", [
      ...votingDates,
      trimmed,
    ]);
    if (updated) setNewCustomChoice("");
  };

  const handleUpdateChoiceAtIndex = async (
    index: number,
    updatedValue: string
  ) => {
    const updated = [...votingDates];
    updated[index] = updatedValue;
    await updateAppState("voting_dates", updated);
  };

  const handleDeleteChoiceAtIndex = async (index: number) => {
    await updateAppState(
      "voting_dates",
      votingDates.filter((_, idx) => idx !== index)
    );
  };

  const getVoteCount = (choice: string) =>
    users.filter(
      (user) =>
        Array.isArray(user.voted_dates) &&
        (user.voted_dates as string[]).includes(choice)
    ).length;

  const updateSeat = async (
    seat: GroupSeat,
    updates: Pick<GroupSeat, "status" | "user_id" | "user_selectable">
  ) => {
    let query = supabase
      .from("seats")
      .update(updates)
      .eq("id", seat.id)
      .eq("status", seat.status)
      .eq("user_selectable", seat.user_selectable);
    query = seat.user_id
      ? query.eq("user_id", seat.user_id)
      : query.is("user_id", null);

    const { data, error } = await query.select("id").maybeSingle();
    if (error) {
      toast.error(error.message || "Could not update that seat.");
      return false;
    }
    if (!data) {
      toast.error("That seat changed in another session. Refreshing the map.");
      await fetchData();
      return false;
    }
    return true;
  };

  const holdOrReleaseSeat = async (seat: GroupSeat) => {
    if (seat.status !== "available" && seat.status !== "held") return;
    setIsSavingSeat(true);
    try {
      const nextStatus = seat.status === "held" ? "available" : "held";
      if (
        await updateSeat(seat, {
          status: nextStatus,
          user_id: null,
          user_selectable: false,
        })
      ) {
        toast.success(
          nextStatus === "held"
            ? `Seat ${seat.row_label}${seat.seat_number} held for the group.`
            : `Seat ${seat.row_label}${seat.seat_number} released.`
        );
        setSelectedSeat(null);
        await fetchData();
      }
    } finally {
      setIsSavingSeat(false);
    }
  };

  const releaseSeat = async (seat: GroupSeat) => {
    setIsSavingSeat(true);
    try {
      if (
        await updateSeat(seat, {
          status: "available",
          user_id: null,
          user_selectable: false,
        })
      ) {
        toast.success(`Seat ${seat.row_label}${seat.seat_number} released.`);
        setSelectedSeat(null);
        await fetchData();
      }
    } finally {
      setIsSavingSeat(false);
    }
  };

  const toggleSeatSelection = async (seat: GroupSeat) => {
    if (seat.status !== "available") return;
    setIsSavingSeat(true);
    try {
      const nextSelectable = !seat.user_selectable;
      if (
        await updateSeat(seat, {
          status: "available",
          user_id: null,
          user_selectable: nextSelectable,
        })
      ) {
        toast.success(
          nextSelectable
            ? `Seat ${seat.row_label}${seat.seat_number} opened for users.`
            : `Seat ${seat.row_label}${seat.seat_number} closed to new selections.`
        );
        setSelectedSeat(null);
        await fetchData();
      }
    } finally {
      setIsSavingSeat(false);
    }
  };

  const assignSeat = async () => {
    if (!selectedSeat || !selectedAttendeeId) return;
    const previousSeat = seats.find(
      (seat) =>
        seat.user_id === selectedAttendeeId &&
        seat.status === "occupied" &&
        seat.id !== selectedSeat.id
    );
    const originalSeat = selectedSeat;
    setIsSavingSeat(true);
    try {
      const assigned = await updateSeat(selectedSeat, {
        status: "occupied",
        user_id: selectedAttendeeId,
        user_selectable: false,
      });
      if (!assigned) return;

      if (previousSeat) {
        const released = await updateSeat(previousSeat, {
          status: "available",
          user_id: null,
          user_selectable: false,
        });
        if (!released) {
          const rollbackError = await supabase
            .from("seats")
            .update({
              status: originalSeat.status,
              user_id: originalSeat.user_id,
              user_selectable: originalSeat.user_selectable,
            })
            .eq("id", originalSeat.id)
            .eq("user_id", selectedAttendeeId);
          if (rollbackError.error) {
            toast.error(
              "The old seat could not be released, and the new assignment could not be rolled back."
            );
          } else {
            toast.error("Could not move the attendee from their current seat.");
          }
          await fetchData();
          return;
        }
      }

      const attendee = users.find((user) => user.id === selectedAttendeeId);
      toast.success(
        `${attendee?.name || "Attendee"} assigned to ${selectedSeat.row_label}${selectedSeat.seat_number}.`
      );
      setSelectedSeat(null);
      setSelectedAttendeeId("");
      await fetchData();
    } finally {
      setIsSavingSeat(false);
    }
  };

  const goingUsers = useMemo(
    () => users.filter((user) => user.is_available === true),
    [users]
  );
  const goingCount = goingUsers.length;
  const paidCount = users.filter(
    (user) => user.payment_status === "approved"
  ).length;
  const assignedCount = seats.filter(
    (seat) => seat.status === "occupied"
  ).length;
  const phase = normalizePhase(appState?.current_phase);
  const seatRows = useMemo(
    () => Array.from(new Set(seats.map((seat) => seat.row_label))).sort(),
    [seats]
  );

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-neutral-950 flex items-center justify-center p-6">
        <div className="w-full max-w-xs space-y-6 text-center">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-green-500/10 border border-green-500/30 text-green-400 flex items-center justify-center mx-auto">
              <Shield className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-mono font-bold uppercase tracking-widest text-white">
              Overwatch Terminal
            </h1>
            <p className="text-xs text-neutral-500">
              Enter command authorization code
            </p>
          </div>
          <form onSubmit={handleLogin} className="space-y-3">
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="h-10 bg-neutral-900 border-neutral-800 text-center tracking-widest text-green-400"
              placeholder="Command Code"
              autoFocus
            />
            <Button
              type="submit"
              className="w-full h-10 bg-green-600 hover:bg-green-500 text-white font-semibold"
            >
              Unlock Overwatch
            </Button>
          </form>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-300"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to kirigta Portal
          </Link>
        </div>
        <Toaster theme="dark" position="top-center" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-300 p-4 sm:p-8 font-mono max-w-6xl mx-auto space-y-8">
      <header className="flex flex-wrap justify-between items-center gap-4 border-b border-neutral-800 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-xl sm:text-2xl text-green-500 font-bold uppercase tracking-widest">
              Overwatch {"//"} Group Booking
            </h1>
            <span className="px-2 py-0.5 rounded text-[11px] bg-green-500/10 border border-green-500/30 text-green-400">
              {phase}
            </span>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-300"
          >
            <ArrowLeft className="w-3 h-3" /> View Live kirigta Portal
          </Link>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={activeTab === "ledger" ? "default" : "outline"}
            onClick={() => setActiveTab("ledger")}
          >
            Payments & Roster
          </Button>
          <Button
            variant={activeTab === "state" ? "default" : "outline"}
            onClick={() => setActiveTab("state")}
          >
            Voting & Phase
          </Button>
          <Button
            variant={activeTab === "seats" ? "default" : "outline"}
            onClick={() => setActiveTab("seats")}
          >
            Group Seat Builder
          </Button>
        </div>
      </header>

      <div className="rounded-xl border border-green-500/20 bg-green-500/5 p-4 text-sm text-green-200">
        <div className="font-semibold">{getGroupShowingLabel()}</div>
        <div className="mt-1 text-xs text-green-200/70">
          This is the fixed group showing. MovieWorld schedule administration is
          no longer part of Overwatch.
        </div>
      </div>

      <section className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-4 sm:p-5 space-y-2">
        <h2 className="text-sm font-bold text-amber-200">
          Marvin&apos;s organizer guide
        </h2>
        <ol className="list-decimal pl-5 text-xs leading-relaxed text-amber-100/80 space-y-1">
          <li>
            In Payments &amp; Roster, expand receipts and mark each member&apos;s
            payment status.
          </li>
          <li>
            In Group Seat Builder, open seats for users, hold seats for the
            group, or assign them to confirmed attendees.
          </li>
          <li>
            Users can claim only seats marked open. Seat selection does not
            require a receipt.
          </li>
        </ol>
      </section>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <SummaryCard label="Registered members" value={users.length} />
        <SummaryCard label="Confirmed going" value={goingCount} />
        <SummaryCard label="Payments approved" value={paidCount} />
        <SummaryCard
          label="Seats assigned"
          value={`${assignedCount} / ${seats.filter((seat) => seat.status !== "space").length}`}
        />
      </div>

      {activeTab === "ledger" && (
        <section className="space-y-4">
          <div>
            <h2 className="text-lg text-white font-bold">Payments & Roster</h2>
            <p className="text-xs text-neutral-500 mt-1">
              Review receipts and mark payment independently from seat selection.
            </p>
          </div>
          <div className="bg-neutral-900/70 rounded-xl overflow-x-auto border border-neutral-800">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-neutral-950 text-neutral-500 uppercase text-[11px]">
                <tr>
                  <th className="p-4">Member</th>
                  <th className="p-4">Going?</th>
                  <th className="p-4">Receipt</th>
                  <th className="p-4">Payment</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800">
                {users.map((user) => (
                  <tr key={user.id} className="hover:bg-neutral-800/40">
                    <td className="p-4 font-bold text-white">
                      <div className="flex items-center gap-3">
                        {user.avatar_url ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={String(user.avatar_url)}
                            className="w-8 h-8 rounded-full object-cover bg-neutral-800 shrink-0"
                            alt=""
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-neutral-800 flex items-center justify-center text-xs shrink-0">
                            {user.name.charAt(0)}
                          </div>
                        )}
                        <span className="truncate max-w-[140px]">
                          {user.name}
                        </span>
                      </div>
                    </td>
                    <td className="p-4">
                      {user.is_available === true ? (
                        <span className="text-green-400 font-bold">YES</span>
                      ) : user.is_available === false ? (
                        <span className="text-red-400 font-bold">NO</span>
                      ) : (
                        <span className="text-neutral-600">TBD</span>
                      )}
                    </td>
                    <td className="p-4">
                      {user.payment_receipt_url ? (
                        <button
                          type="button"
                          onClick={() =>
                            setReceiptPreview({
                              url: String(user.payment_receipt_url),
                              memberName: user.name,
                            })
                          }
                          className="inline-flex items-center gap-2 text-green-400 hover:text-green-300"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={String(user.payment_receipt_url)}
                            alt={`${user.name}'s receipt thumbnail`}
                            className="h-9 w-12 rounded border border-neutral-700 bg-neutral-950 object-cover"
                          />
                          <span className="underline underline-offset-2">
                            Expand
                          </span>
                        </button>
                      ) : (
                        <span className="text-neutral-600">None</span>
                      )}
                    </td>
                    <td className="p-4">
                      <span
                        className={`px-2 py-1 rounded text-[11px] font-bold ${
                          user.payment_status === "approved"
                            ? "bg-green-500/15 text-green-400 border border-green-500/30"
                            : user.payment_status === "pending"
                            ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                            : "bg-neutral-800 text-neutral-400"
                        }`}
                      >
                        {String(user.payment_status || "unpaid").toUpperCase()}
                      </span>
                    </td>
                    <td className="p-4 text-right space-x-2 whitespace-nowrap">
                      <Button
                        size="xs"
                        variant={
                          user.payment_status === "approved"
                            ? "outline"
                            : "default"
                        }
                        onClick={() =>
                          toggleUserStatus(user.id, user.payment_status)
                        }
                      >
                        {user.payment_status === "approved"
                          ? "Set Pending"
                          : "Approve Payment"}
                      </Button>
                      {user.pending_password_hash ? (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => approvePasswordChange(user)}
                          className="border-amber-500/40 text-amber-300"
                        >
                          Approve Password
                        </Button>
                      ) : null}
                      <Button
                        size="icon-xs"
                        variant="destructive"
                        title="Remove Member"
                        onClick={() => deleteUser(user)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-neutral-600">
                      No members registered yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === "state" && (
        <section className="space-y-8 max-w-3xl">
          <div className="space-y-6 bg-neutral-900/70 p-6 rounded-xl border border-neutral-800">
            <h2 className="text-lg font-bold text-white">
              Phase Controller
            </h2>
            <div className="space-y-2">
              <label className="text-xs text-neutral-400 uppercase">
                Current Phase
              </label>
              <select
                value={phase}
                onChange={(event) => changePhase(event.target.value)}
                className="w-full bg-neutral-950 border border-neutral-800 p-2.5 rounded-lg text-white text-sm focus:outline-none focus:border-green-500"
              >
                <option value="RSVP_OPEN">Phase 1: Vote</option>
                <option value="DATE_CONFIRMATION">
                  Phase 2: Date Confirmation
                </option>
                <option value="FINAL_BOOKING">
                  Phase 3: Final Booking
                </option>
              </select>
              <p className="text-xs text-neutral-500">
                Opening the final phase locks the group showing and prepares its
                seat map.
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-xs text-neutral-400 uppercase">
                Winning Date &amp; Time (Phases 1–2)
              </label>
              <Input
                value={String(appState?.winning_date || "")}
                onChange={(event) =>
                  setAppState((current) =>
                    current
                      ? { ...current, winning_date: event.target.value }
                      : { winning_date: event.target.value }
                  )
                }
                onBlur={(event) =>
                  updateAppState("winning_date", event.target.value)
                }
                placeholder="e.g. 2026-12-20 • 3:30 PM"
                className="h-9 bg-neutral-950 border-neutral-800"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs text-neutral-400 uppercase">
                Cinema Details (Phases 1–2)
              </label>
              <Input
                value={String(appState?.cinema_details || "")}
                onChange={(event) =>
                  setAppState((current) =>
                    current
                      ? { ...current, cinema_details: event.target.value }
                      : { cinema_details: event.target.value }
                  )
                }
                onBlur={(event) =>
                  updateAppState("cinema_details", event.target.value)
                }
                placeholder="Robinsons Marasbaras · Cinema 4"
                className="h-9 bg-neutral-950 border-neutral-800"
              />
            </div>

            <div className="space-y-4 pt-6 border-t border-neutral-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-green-400 uppercase tracking-wider">
                  Voting Date &amp; Time Choices
                </label>
                <span className="text-xs text-neutral-500">
                  {votingDates.length} options
                </span>
              </div>

              <div className="bg-neutral-950 p-4 rounded-xl border border-neutral-800 space-y-3">
                <div className="text-xs text-neutral-400 uppercase tracking-wider">
                  Add Date &amp; Showtime Slot
                </div>
                <div className="flex flex-wrap sm:flex-nowrap items-end gap-3">
                  <div className="space-y-1 flex-1 min-w-[140px]">
                    <label className="text-xs text-neutral-500">Date</label>
                    <Input
                      type="date"
                      value={newChoiceDate}
                      onChange={(event) => setNewChoiceDate(event.target.value)}
                      className="bg-neutral-900 border-neutral-800 text-white"
                    />
                  </div>
                  <div className="space-y-1 flex-1 min-w-[120px]">
                    <label className="text-xs text-neutral-500">
                      Time (Optional)
                    </label>
                    <Input
                      type="time"
                      value={newChoiceTime}
                      onChange={(event) => setNewChoiceTime(event.target.value)}
                      className="bg-neutral-900 border-neutral-800 text-white"
                    />
                  </div>
                  <Button
                    type="button"
                    onClick={handleAddDateChoice}
                    className="bg-green-600 hover:bg-green-500 text-white shrink-0"
                  >
                    <CalendarDays className="w-4 h-4 mr-1" /> Add Slot
                  </Button>
                </div>
                <div className="pt-3 border-t border-neutral-900 flex gap-2">
                  <Input
                    value={newCustomChoice}
                    onChange={(event) => setNewCustomChoice(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        handleAddCustomChoice();
                      }
                    }}
                    placeholder="Or add a custom choice"
                    className="bg-neutral-900 border-neutral-800 text-white flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleAddCustomChoice}
                    className="shrink-0"
                  >
                    Add Custom
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                {votingDates.map((choice, index) => {
                  const parsed = parseDateChoice(choice);
                  const votes = getVoteCount(choice);
                  const isWinning = appState?.winning_date === choice;

                  return (
                    <div
                      key={`${index}-${choice}`}
                      className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3 rounded-xl border ${
                        isWinning
                          ? "bg-green-950/20 border-green-500/50"
                          : "bg-neutral-950 border-neutral-800"
                      }`}
                    >
                      {parsed.isDate ? (
                        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-1">
                          <Input
                            type="date"
                            value={parsed.date}
                            onChange={(event) => {
                              if (event.target.value) {
                                handleUpdateChoiceAtIndex(
                                  index,
                                  buildDateChoice(
                                    event.target.value,
                                    parsed.time24
                                  )
                                );
                              }
                            }}
                            className="bg-neutral-900 border-neutral-800 text-white w-40"
                          />
                          <div className="flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                            <Input
                              type="time"
                              value={parsed.time24}
                              onChange={(event) =>
                                handleUpdateChoiceAtIndex(
                                  index,
                                  buildDateChoice(
                                    parsed.date,
                                    event.target.value
                                  )
                                )
                              }
                              className="bg-neutral-900 border-neutral-800 text-green-400 w-32"
                              title="Set or update time for this date"
                            />
                            {parsed.time24 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateChoiceAtIndex(index, parsed.date)
                                }
                                className="text-xs text-neutral-500 hover:text-neutral-300 px-1"
                                title="Clear time"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <Input
                          defaultValue={choice}
                          onBlur={(event) => {
                            const value = event.target.value.trim();
                            if (value && value !== choice) {
                              handleUpdateChoiceAtIndex(index, value);
                            }
                          }}
                          className="bg-neutral-900 border-neutral-800 text-neutral-200 flex-1"
                        />
                      )}
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs px-2 py-1 rounded bg-neutral-900 border border-neutral-800 text-neutral-400">
                          {votes} {votes === 1 ? "vote" : "votes"}
                        </span>
                        <Button
                          type="button"
                          size="xs"
                          variant={isWinning ? "default" : "outline"}
                          onClick={() => updateAppState("winning_date", choice)}
                          title="Set as winning date and time"
                        >
                          <Trophy className="w-3 h-3 mr-1" />
                          {isWinning ? "Winner" : "Set Winner"}
                        </Button>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="destructive"
                          onClick={() => handleDeleteChoiceAtIndex(index)}
                          title="Delete choice"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
                {votingDates.length === 0 && (
                  <div className="text-center text-sm text-neutral-600 py-4">
                    No voting choices configured yet.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {activeTab === "seats" && (
        <section className="space-y-6">
          <div>
            <h2 className="text-lg text-white font-bold">Group Seat Builder</h2>
            <p className="text-xs text-neutral-500 mt-1">
              Click a seat to open it for users, hold it for the group, assign it
              to an attendee, or release it. Only explicitly opened seats can
              be claimed.
            </p>
          </div>

          <div className="w-full max-w-4xl mx-auto pt-2">
            <div className="h-1.5 w-full bg-gradient-to-r from-transparent via-green-500/60 to-transparent rounded-full" />
            <div className="text-center text-neutral-500 text-[11px] font-mono mt-3 uppercase tracking-[0.5em]">
              Cinema Screen
            </div>
          </div>

          <div className="space-y-3 overflow-x-auto py-2">
            {seatRows.map((row) => (
              <div
                key={row}
                className="flex justify-center items-center gap-2 min-w-max mx-auto"
              >
                <div className="w-6 text-center text-neutral-500 font-bold">
                  {row}
                </div>
                <div className="flex gap-1.5">
                  {seats
                    .filter((seat) => seat.row_label === row)
                    .map((seat) => {
                      const name = seat.users?.name || "";
                      const selected = selectedSeat?.id === seat.id;
                      return (
                        <div key={seat.id} className="w-9 sm:w-11">
                          <button
                            type="button"
                            disabled={
                              seat.status === "space" ||
                              seat.status === "unavailable"
                            }
                            onClick={() => {
                              setSelectedSeat(seat);
                              setSelectedAttendeeId(
                                seat.status === "occupied" && seat.user_id
                                  ? seat.user_id
                                  : ""
                              );
                            }}
                            title={`${row}${seat.seat_number}: ${
                              seat.status === "occupied"
                                ? `Assigned to ${name || "attendee"}`
                                : seat.status === "held"
                                ? "Held for group"
                                : seat.status === "available"
                                ? seat.user_selectable
                                  ? "Open for users"
                                  : "Not open to users"
                                : seat.status
                            }`}
                            className={`w-9 h-9 sm:w-11 sm:h-11 rounded-md border text-[10px] sm:text-xs font-bold ${
                              selected
                                ? "ring-2 ring-white/80"
                                : ""
                            } ${
                              seat.status === "occupied"
                                ? "bg-blue-950/70 border-blue-500/50 text-blue-200"
                                : seat.status === "held"
                                ? "bg-amber-950/50 border-amber-500/50 text-amber-200"
                                : seat.status === "available"
                                ? seat.user_selectable
                                    ? "bg-green-950/30 border-green-500/40 text-green-300 hover:bg-green-500/20"
                                    : "bg-neutral-900 border-neutral-700 text-neutral-400"
                                : "bg-transparent border-dashed border-neutral-800 text-neutral-700"
                            }`}
                          >
                            {seat.status === "space" ? "" : seat.seat_number}
                          </button>
                          {seat.status === "occupied" && (
                            <span className="block text-[8px] text-center text-neutral-400 truncate">
                              {name}
                            </span>
                          )}
                        </div>
                      );
                    })}
                </div>
                <div className="w-6 text-center text-neutral-500 font-bold">
                  {row}
                </div>
              </div>
            ))}
            {seats.length === 0 && (
              <div className="text-center text-sm text-neutral-500 py-12">
                The group seat map is being prepared.
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-center gap-4 text-xs text-neutral-400">
            <Legend
              color="bg-green-950 border-green-500/40"
              label="Open for users"
            />
            <Legend
              color="bg-neutral-900 border-neutral-700"
              label="Not opened"
            />
            <Legend color="bg-amber-950 border-amber-500/50" label="Held" />
            <Legend color="bg-blue-950 border-blue-500/50" label="Assigned" />
            <Legend
              color="bg-transparent border-dashed border-neutral-700"
              label="Aisle"
            />
          </div>

          {selectedSeat && selectedSeat.status !== "space" && (
            <div className="bg-neutral-900/70 p-5 rounded-xl border border-neutral-800 space-y-4 max-w-xl mx-auto">
              <div>
                <h3 className="text-white font-bold">
                  Seat {selectedSeat.row_label}
                  {selectedSeat.seat_number}
                </h3>
                <p className="text-xs text-neutral-500 mt-1">
                  Status: {selectedSeat.status}
                  {selectedSeat.status === "available"
                    ? selectedSeat.user_selectable
                      ? " · open to users"
                      : " · not open to users"
                    : ""}
                  {selectedSeat.users?.name
                    ? ` · ${selectedSeat.users.name}`
                    : ""}
                </p>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs text-neutral-400">
                  Assign to a confirmed attendee
                </span>
                <select
                  value={selectedAttendeeId}
                  onChange={(event) =>
                    setSelectedAttendeeId(event.target.value)
                  }
                  className="w-full rounded-md bg-neutral-950 border border-neutral-800 p-2.5 text-sm text-white"
                >
                  <option value="">Select an attendee</option>
                  {goingUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={assignSeat}
                  disabled={
                    isSavingSeat ||
                    !selectedAttendeeId ||
                    selectedSeat.status === "unavailable"
                  }
                  className="bg-green-600 hover:bg-green-500"
                >
                  Assign / Reassign
                </Button>
                {selectedSeat.status === "available" && (
                  <Button
                    variant="outline"
                    onClick={() => toggleSeatSelection(selectedSeat)}
                    disabled={isSavingSeat}
                  >
                    {selectedSeat.user_selectable
                      ? "Stop User Selection"
                      : "Open for Users"}
                  </Button>
                )}
                {(selectedSeat.status === "available" ||
                  selectedSeat.status === "held") && (
                  <Button
                    variant="outline"
                    onClick={() => holdOrReleaseSeat(selectedSeat)}
                    disabled={isSavingSeat}
                  >
                    {selectedSeat.status === "held"
                      ? "Release Group Hold"
                      : "Hold for Group"}
                  </Button>
                )}
                {selectedSeat.status !== "available" && (
                  <Button
                    variant="outline"
                    onClick={() => releaseSeat(selectedSeat)}
                    disabled={isSavingSeat}
                  >
                    Release Seat
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => setSelectedSeat(null)}
                  disabled={isSavingSeat}
                >
                  Close
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
      {receiptPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Receipt image for ${receiptPreview.memberName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-3 sm:p-6"
        >
          <div className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-neutral-700 bg-neutral-950 shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-neutral-800 px-4 py-3">
              <h2 className="truncate text-sm font-semibold text-white">
                Receipt · {receiptPreview.memberName}
              </h2>
              <div className="flex shrink-0 items-center gap-3">
                <a
                  href={receiptPreview.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-green-400 underline underline-offset-2 hover:text-green-300"
                >
                  Open original
                </a>
                <button
                  type="button"
                  onClick={() => setReceiptPreview(null)}
                  aria-label="Close receipt preview"
                  className="rounded-md p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-2 sm:p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={receiptPreview.url}
                alt={`Receipt from ${receiptPreview.memberName}`}
                className="max-h-[80vh] max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
      <Toaster theme="dark" position="top-center" />
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-neutral-900/60 border border-neutral-800 rounded-xl p-4">
      <div className="text-[11px] text-neutral-500 uppercase">{label}</div>
      <div className="text-2xl font-bold text-white mt-1">{value}</div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center">
      <i className={`inline-block w-3 h-3 border mr-1 ${color}`} />
      {label}
    </span>
  );
}
