import { supabase } from "@/lib/supabase";

export const GROUP_SHOWING = {
  venue: "Robinsons Marasbaras",
  show_date: "2026-12-20",
  cinema: "Cinema 4",
  showtime: "15:30",
};

export type GroupSchedule = {
  id: string;
  venue: string;
  show_date: string;
  cinema: string;
  showtime: string;
};

export type GroupSeat = {
  id: string;
  booking_schedule_id: string;
  row_label: string;
  seat_number: number;
  status: "available" | "held" | "occupied" | "unavailable" | "space";
  user_selectable: boolean;
  user_id: string | null;
  users?: { name: string; avatar_url: string } | null;
};

const ROWS = "ABCDEFGHIJKLMNO".split("");

export async function ensureGroupSchedule(): Promise<GroupSchedule> {
  const { data: existing, error: lookupError } = await supabase
    .from("movie_schedules")
    .select("id, venue, show_date, cinema, showtime")
    .eq("venue", GROUP_SHOWING.venue)
    .eq("show_date", GROUP_SHOWING.show_date)
    .eq("cinema", GROUP_SHOWING.cinema)
    .eq("showtime", GROUP_SHOWING.showtime)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (existing) return existing as GroupSchedule;

  const { data: inserted, error: insertError } = await supabase
    .from("movie_schedules")
    .insert(GROUP_SHOWING)
    .select("id, venue, show_date, cinema, showtime")
    .single();

  if (!insertError && inserted) return inserted as GroupSchedule;
  if (insertError?.code !== "23505") {
    throw insertError || new Error("Could not create the group booking showing.");
  }

  const { data: raced, error: raceLookupError } = await supabase
    .from("movie_schedules")
    .select("id, venue, show_date, cinema, showtime")
    .eq("venue", GROUP_SHOWING.venue)
    .eq("show_date", GROUP_SHOWING.show_date)
    .eq("cinema", GROUP_SHOWING.cinema)
    .eq("showtime", GROUP_SHOWING.showtime)
    .single();

  if (raceLookupError) throw raceLookupError;
  return raced as GroupSchedule;
}

export async function ensureGroupSeatMap(scheduleId: string): Promise<void> {
  const expectedSeats = ROWS.flatMap((rowLabel) => {
    const lowerSection = rowLabel >= "I";
    const seatCount = lowerSection ? 20 : 19;
    const aislePositions = lowerSection ? [7, 14] : [6, 14];

    return Array.from({ length: seatCount }, (_, index) => {
      const seatNumber = index + 1;
      return {
        booking_schedule_id: scheduleId,
        row_label: rowLabel,
        seat_number: seatNumber,
        status: aislePositions.includes(seatNumber) ? "space" : "available",
        user_selectable: false,
      };
    });
  });

  const { data: existing, error: lookupError } = await supabase
    .from("seats")
    .select("row_label, seat_number")
    .eq("booking_schedule_id", scheduleId);
  if (lookupError) throw lookupError;

  const existingKeys = new Set(
    (existing || []).map((seat) => `${seat.row_label}:${seat.seat_number}`)
  );
  const missingSeats = expectedSeats.filter(
    (seat) => !existingKeys.has(`${seat.row_label}:${seat.seat_number}`)
  );
  if (missingSeats.length === 0) return;

  const { error } = await supabase.from("seats").upsert(missingSeats, {
    onConflict: "booking_schedule_id,row_label,seat_number",
    ignoreDuplicates: true,
  });

  if (error) throw error;
}

export function getGroupShowingLabel(): string {
  const date = new Date(`${GROUP_SHOWING.show_date}T00:00:00`);
  const formattedDate = new Intl.DateTimeFormat("en", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
  return `${GROUP_SHOWING.venue} · ${GROUP_SHOWING.cinema} · ${formattedDate} · 3:30 PM`;
}
