"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useUser } from "@/lib/UserContext";
import { Armchair, CheckCircle2, UserRound } from "lucide-react";
import {
  GROUP_SEAT_LAYOUT,
  getGroupScreenLabel,
  getGroupSeatSections,
  type GroupSeat,
} from "@/lib/groupBooking";

export default function SeatSelection({
  scheduleId,
  scheduleLabel,
}: {
  scheduleId: string;
  scheduleLabel: string;
}) {
  const { user } = useUser();
  const [seats, setSeats] = useState<GroupSeat[]>([]);
  const [selectedSeat, setSelectedSeat] = useState<GroupSeat | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [isReleasing, setIsReleasing] = useState(false);
  const [hoveredSeat, setHoveredSeat] = useState<{
    seat: GroupSeat;
    left: number;
    top: number;
  } | null>(null);

  const fetchSeats = useCallback(async () => {
    const { data, error } = await supabase
      .from("seats")
      .select("*, users(name, avatar_url)")
      .eq("booking_schedule_id", scheduleId)
      .order("row_label", { ascending: true })
      .order("seat_number", { ascending: true });

    if (error) {
      console.error("Error fetching group seats:", error);
      toast.error("Could not load the group seat map.");
      return;
    }
    if (data) setSeats(data as GroupSeat[]);
  }, [scheduleId]);

  useEffect(() => {
    fetchSeats();

    const channel = supabase
      .channel("public:seats")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "seats" },
        () => {
          fetchSeats();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchSeats]);

  const myCurrentSeat = user
    ? seats.find((s) => s.user_id === user.id && s.status === "occupied")
    : undefined;

  const handleSeatClick = (seat: GroupSeat) => {
    if (!user) return;
    if (seat.id === myCurrentSeat?.id) {
      toast("That's already your locked seat! Use \"Release seat\" to unselect it.");
      return;
    }
    if (seat.status !== "available" || !seat.user_selectable) return;

    setSelectedSeat(seat);
    setIsModalOpen(true);
  };

  const releaseSeat = async () => {
    if (!myCurrentSeat || !user) return;
    setIsReleasing(true);

    try {
      const { data: released, error } = await supabase
        .from("seats")
        .update({ status: "available", user_id: null })
        .eq("id", myCurrentSeat.id)
        .eq("user_id", user.id)
        .select("id")
        .maybeSingle();

      if (error) {
        toast.error(error.message || "Could not release your seat.");
        return;
      }
      if (!released) {
        toast.error("Could not release your seat. Please try again.");
        await fetchSeats();
        return;
      }

      toast.success(
        `Seat ${myCurrentSeat.row_label}${myCurrentSeat.seat_number} released.`
      );
      await fetchSeats();
    } finally {
      setIsReleasing(false);
    }
  };

  const confirmSeat = async () => {
    if (!selectedSeat || !user) return;
    setIsClaiming(true);

    try {
      const { data: claimed, error } = await supabase
        .from("seats")
        .update({ status: "occupied", user_id: user.id })
        .eq("id", selectedSeat.id)
        .eq("status", "available")
        .eq("user_selectable", true)
        .select()
        .maybeSingle();

      if (error) {
        toast.error(error.message || "Could not claim that seat.");
        return;
      }
      if (!claimed) {
        toast.error("That seat is no longer open. Choose another seat.");
        return;
      }

      if (myCurrentSeat) {
        const { data: released, error: releaseError } = await supabase
          .from("seats")
          .update({ status: "available", user_id: null })
          .eq("id", myCurrentSeat.id)
          .eq("user_id", user.id)
          .select("id")
          .maybeSingle();

        if (releaseError || !released) {
          const { error: rollbackError } = await supabase
            .from("seats")
            .update({ status: "available", user_id: null })
            .eq("id", selectedSeat.id)
            .eq("user_id", user.id);
          if (rollbackError) {
            console.error("Could not roll back the new seat claim:", rollbackError);
            toast.error(
              "Your old seat could not be released, and the new claim could not be rolled back."
            );
            await fetchSeats();
            return;
          }
          toast.error(
            releaseError?.message || "Could not switch from your current seat."
          );
          return;
        }
      }

      toast.success(
        `Seat ${selectedSeat.row_label}${selectedSeat.seat_number} locked in!`
      );
      await fetchSeats();
    } finally {
      setIsClaiming(false);
      setIsModalOpen(false);
      setSelectedSeat(null);
    }
  };

  const selectableSeatCount = seats.filter(
    (seat) => seat.status === "available" && seat.user_selectable
  ).length;
  const showClaimedSeat = (seat: GroupSeat, element: HTMLButtonElement) => {
    if (seat.status !== "occupied") return;
    const bounds = element.getBoundingClientRect();
    setHoveredSeat({
      seat,
      left: Math.min(
        Math.max(bounds.left + bounds.width / 2, 100),
        window.innerWidth - 100
      ),
      top: bounds.top,
    });
  };
  const renderSeat = (seat: GroupSeat) => {
    const isMine = user && seat.user_id === user.id;
    const isOpen = seat.status === "available" && seat.user_selectable;
    const title =
      seat.status === "occupied"
        ? `Claimed by ${seat.users?.name || "kirigta Member"}`
        : seat.status === "held"
        ? `Held for the group: Seat ${seat.row_label}${seat.seat_number}`
        : seat.status === "available"
        ? isOpen
          ? `Seat ${seat.row_label}${seat.seat_number} — Open for selection`
          : `Seat ${seat.row_label}${seat.seat_number} — Not opened yet`
        : "Unavailable";

    return (
      <button
        key={seat.id}
        onClick={() => handleSeatClick(seat)}
        disabled={!isOpen && !isMine && seat.status !== "occupied"}
        aria-disabled={!isOpen && !isMine}
        aria-label={`${seat.row_label}${seat.seat_number}: ${title}`}
        title={seat.status === "occupied" ? undefined : title}
        onMouseEnter={(event) =>
          showClaimedSeat(seat, event.currentTarget)
        }
        onMouseLeave={() => setHoveredSeat(null)}
        onFocus={(event) => showClaimedSeat(seat, event.currentTarget)}
        onBlur={() => setHoveredSeat(null)}
        className={`w-5 h-5 overflow-hidden rounded-t-md rounded-b-sm border transition-all duration-150 flex items-center justify-center ${
          isMine
            ? "border-green-400 bg-green-500/20 ring-2 ring-green-500/40 shadow-[0_0_10px_rgba(34,197,94,0.3)]"
            : isOpen
            ? "border-green-500/40 bg-green-950/20 hover:bg-green-500/20 hover:border-green-400 cursor-pointer"
            : seat.status === "available"
            ? "border-neutral-800 bg-neutral-950/70 cursor-not-allowed"
            : seat.status === "occupied"
            ? "border-sky-400/70 bg-sky-950/80 shadow-[0_0_8px_rgba(56,189,248,0.35)] cursor-pointer"
            : seat.status === "held"
            ? "border-amber-500/50 bg-amber-950/30 cursor-not-allowed"
            : "border-neutral-900 bg-neutral-950 opacity-20 cursor-not-allowed"
        }`}
      >
        {seat.status === "occupied" ? (
          seat.users?.avatar_url ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={seat.users.avatar_url}
              alt=""
              className="w-full h-full object-cover"
            />
          ) : (
            <UserRound className="w-3.5 h-3.5 text-sky-200" />
          )
        ) : (
          <Armchair
            className={`w-3.5 h-3.5 ${
              isOpen || isMine
                ? "text-green-400"
                : seat.status === "held"
                ? "text-amber-300"
                : "text-neutral-500"
            }`}
          />
        )}
      </button>
    );
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-10 pb-24 space-y-10">
      <header className="text-center space-y-3">
        <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-green-400">
          <Armchair className="w-3.5 h-3.5" /> Final Booking {"//"} Group Seats
        </div>
        <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
          Claim Your Seat
        </h1>
        <p className="text-sm text-neutral-400 max-w-lg mx-auto">
          The map shows where other group members are buying their seats, so
          use it to coordinate if you want to sit nearby. Select a green seat
          to mark your choice .

          This does not purchase a ticket; this just to mark where you bought your ticket or where you want to sit if you bought your ticket through marvin.
          {myCurrentSeat && " Click another open seat anytime to switch."}
        </p>
      </header>

      <div className="max-w-3xl mx-auto text-center text-xs font-mono text-green-400/80 uppercase tracking-wider">
        Our group booking map · {scheduleLabel}
      </div>

      {/* Personal Seat Status Bar */}
      <div className="max-w-xl mx-auto">
        {myCurrentSeat && (
          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-green-500/10 border border-green-500/40">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-green-500 text-neutral-950 font-mono font-extrabold text-sm flex items-center justify-center">
                {myCurrentSeat.row_label}
                {myCurrentSeat.seat_number}
              </div>
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-green-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Seat Locked
                </div>
                <div className="text-sm font-semibold text-white">
                  Row {myCurrentSeat.row_label}, Seat{" "}
                  {myCurrentSeat.seat_number}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-neutral-400 hidden sm:inline">
                Click any open seat to switch
              </span>
              <Button
                variant="outline"
                className="h-8 px-3 text-xs"
                onClick={releaseSeat}
                disabled={isReleasing || isClaiming}
              >
                {isReleasing ? "Releasing..." : "Release seat"}
              </Button>
            </div>
          </div>
        )}
      </div>

      {!myCurrentSeat && selectableSeatCount === 0 && (
        <p className="text-center text-sm text-neutral-500">
          No seats are open yet. Check back after Overwatch marks seats available.
        </p>
      )}

      {/* Screen Indicator */}
      <div className="w-full max-w-[640px] mx-auto pt-2">
        <div className="h-7 flex items-center justify-center rounded-sm bg-neutral-300 text-neutral-950 text-xs font-extrabold tracking-wide">
          {getGroupScreenLabel()}
        </div>
      </div>

      {/* Seating Grid */}
      <div className="space-y-2 overflow-x-auto py-2">
        {GROUP_SEAT_LAYOUT.map(({ rowLabel: row, sectionCounts }) => {
          const sections = getGroupSeatSections(
            row,
            seats.filter((seat) => seat.row_label === row)
          );
          return (
            <div
              key={row}
              className="mx-auto flex w-[612px] items-center justify-start gap-2"
            >
              <div className="w-6 text-center text-neutral-500 font-mono font-bold text-sm">
                {row}
              </div>
              <div className="flex items-center gap-8">
                <div
                  className={`flex gap-1 ${
                    sectionCounts[0] === 0 ? "w-[140px]" : ""
                  }`}
                >
                  {sections.left.map(renderSeat)}
                </div>
                <div className="flex gap-1">
                  {sections.middle.map(renderSeat)}
                </div>
                <div className="flex gap-1">
                  {sections.right.map(renderSeat)}
                </div>
              </div>
            </div>
          );
        })}

        {seats.length === 0 && (
          <div className="text-center text-neutral-500 py-12 text-sm">
            No seats have been configured on the map yet.
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-center gap-6 pt-4 text-xs text-neutral-400">
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm border border-green-500/50 bg-green-950/40" />
          <span>Open for selection</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm border border-neutral-800 bg-neutral-950" />
          <span>Not opened yet</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm border border-green-400 bg-green-500/40" />
          <span>Your Seat</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm border border-sky-400/70 bg-sky-950" />
          <span>Occupied</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm border border-amber-500/50 bg-amber-950/50" />
          <span>Reserved na by randoms</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm border border-neutral-900 bg-neutral-950 opacity-30" />
          <span>Unavailable</span>
        </div>
      </div>

      {hoveredSeat &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            className="pointer-events-none fixed z-[100] flex -translate-x-1/2 -translate-y-full items-center gap-2 rounded-lg border border-sky-400/40 bg-neutral-900 px-3 py-2 text-left shadow-xl"
            style={{ left: hoveredSeat.left, top: hoveredSeat.top - 8 }}
          >
            {hoveredSeat.seat.users?.avatar_url ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={hoveredSeat.seat.users.avatar_url}
                alt=""
                className="h-7 w-7 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-500/15 text-sky-300">
                <UserRound className="h-4 w-4" />
              </span>
            )}
            <span className="min-w-0">
              <span className="block max-w-40 truncate text-xs font-semibold text-white">
                {hoveredSeat.seat.users?.name || "Group member"}
              </span>
              <span className="block text-[10px] text-neutral-400">
                Seat {hoveredSeat.seat.row_label}
                {hoveredSeat.seat.seat_number}
              </span>
            </span>
          </div>,
          document.body
        )}

      {/* Confirmation Modal */}
      {isModalOpen && selectedSeat && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <Card className="w-full max-w-sm bg-neutral-900 border-neutral-800">
            <CardContent className="pt-6 text-center space-y-5">
              <div className="w-16 h-16 mx-auto bg-green-500/15 border border-green-500/50 rounded-t-2xl rounded-b-lg flex items-center justify-center">
                <span className="text-2xl font-mono font-extrabold text-green-400">
                  {selectedSeat.row_label}
                  {selectedSeat.seat_number}
                </span>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xl font-bold text-white">
                  {myCurrentSeat
                    ? `Switch to Seat ${selectedSeat.row_label}${selectedSeat.seat_number}?`
                    : `Claim Seat ${selectedSeat.row_label}${selectedSeat.seat_number}?`}
                </h3>
                <p className="text-xs text-neutral-400">
                  {myCurrentSeat
                    ? `This will release your current seat (${myCurrentSeat.row_label}${myCurrentSeat.seat_number}) and move you to ${selectedSeat.row_label}${selectedSeat.seat_number}.`
                    : `Locking this spot under ${user?.name}.`}
                </p>
              </div>
              <div className="flex gap-3 pt-2">
                <Button
                  variant="outline"
                  className="flex-1 h-10"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isClaiming}
                >
                  Cancel
                </Button>
                <Button
                  className="flex-1 h-10 bg-green-600 hover:bg-green-500 text-white font-semibold"
                  onClick={confirmSeat}
                  disabled={isClaiming}
                >
                  {isClaiming ? "Locking..." : "Confirm Seat"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}