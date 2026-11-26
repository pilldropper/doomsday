"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Ticket } from "lucide-react";
import { supabase } from "@/lib/supabase";
import PaymentPhase from "./PaymentPhase";
import SeatSelection from "./SeatSelection";
import {
  ensureGroupSchedule,
  ensureGroupSeatMap,
  getGroupShowingLabel,
} from "@/lib/groupBooking";

export default function BookingPhase() {
  const [scheduleId, setScheduleId] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;

    async function prepareBooking() {
      try {
        const schedule = await ensureGroupSchedule();
        await ensureGroupSeatMap(schedule.id);
        const { error } = await supabase
          .from("app_state")
          .update({
            current_phase: "FINAL_BOOKING",
            booking_schedule_id: schedule.id,
            winning_date: "2026-12-20 • 3:30 PM",
            cinema_details: "Robinsons Marasbaras · Cinema 4",
          })
          .eq("id", 1);
        if (error) throw error;
        if (active) setScheduleId(schedule.id);
      } catch (error: unknown) {
        console.error("Could not prepare the group booking:", error);
        if (active) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "Could not load the group booking."
          );
        }
      }
    }

    prepareBooking();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 pb-24 space-y-8">
      <header className="text-center space-y-3">
        <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-green-400">
          <Ticket className="w-3.5 h-3.5" /> Final Phase {"//"} Payment & Seats
        </div>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
          Group Booking
        </h1>
        <p className="text-sm text-neutral-400">{getGroupShowingLabel()}</p>
        <p className="text-xs text-neutral-500">
          Payment approval and seat selection are separate. Everyone who
          confirmed they are going can choose a seat opened by Overwatch.
        </p>
      </header>

      <section className="max-w-3xl mx-auto rounded-xl border border-blue-500/25 bg-blue-950/20 p-4 sm:p-5 space-y-2">
        <h2 className="text-sm font-bold text-blue-200">
          Book with Marvin or buy your own ticket
        </h2>
        <p className="text-xs sm:text-sm leading-relaxed text-blue-100/80">
          Ask Marvin to buy your ticket with the group, or purchase it yourself
          for {getGroupShowingLabel()}. If you buy your own ticket, upload the
          receipt below so Marvin can keep track. To sit near each other,
          coordinate seat numbers using the seat map further down before
          tickets are purchased. Claiming a seat on the map records your choice;
          it does not buy a ticket.
        </p>
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-950/30 p-4 text-sm text-red-300"
        >
          Could not prepare the seat map: {errorMessage}
        </div>
      ) : scheduleId ? (
        <div className="space-y-10">
          <PaymentPhase />
          <SeatSelection
            scheduleId={scheduleId}
            scheduleLabel={getGroupShowingLabel()}
          />
        </div>
      ) : (
        <div className="flex items-center justify-center gap-3 py-12 text-sm text-neutral-400">
          <LoaderCircle className="h-4 w-4 animate-spin text-green-400" />
          Preparing the group seat map…
        </div>
      )}
    </div>
  );
}
