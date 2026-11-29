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

export const GROUP_SEAT_LAYOUT = [
  { rowLabel: "A", sectionCounts: [0, 9, 3] },
  ...Array.from("BCDEFGH", (rowLabel) => ({
    rowLabel,
    sectionCounts: [6, 9, 6] as const,
  })),
  ...Array.from("IJKL", (rowLabel) => ({
    rowLabel,
    sectionCounts: [6, 9, 7] as const,
  })),
] as const;

export type GroupSeatSections = {
  left: GroupSeat[];
  middle: GroupSeat[];
  right: GroupSeat[];
};

export function getGroupSeatSections(
  rowLabel: string,
  rowSeats: GroupSeat[]
): GroupSeatSections {
  const rowLayout = GROUP_SEAT_LAYOUT.find(
    (row) => row.rowLabel === rowLabel
  );
  if (!rowLayout) return { left: [], middle: [], right: [] };

  let seatIndex = 0;
  const takeSection = (seatCount: number) => {
    const section = rowSeats.slice(seatIndex, seatIndex + seatCount);
    seatIndex += seatCount;
    if (seatCount > 0 && rowSeats[seatIndex]?.status === "space") {
      seatIndex += 1;
    }
    return section;
  };

  return {
    left: takeSection(rowLayout.sectionCounts[0]),
    middle: takeSection(rowLayout.sectionCounts[1]),
    right: takeSection(rowLayout.sectionCounts[2]),
  };
}

export function getGroupScreenLabel(): string {
  const [hours, minutes] = GROUP_SHOWING.showtime.split(":").map(Number);
  const time = `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${
    hours < 12 ? "AM" : "PM"
  }`;
  return `MOVIE SCREEN - ${time} @ ${GROUP_SHOWING.cinema}`;
}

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
  const expectedSeats = GROUP_SEAT_LAYOUT.flatMap(
    ({ rowLabel, sectionCounts }) => {
      const rowSeats: {
        booking_schedule_id: string;
        row_label: string;
        seat_number: number;
        status: "available" | "space";
        user_selectable: boolean;
      }[] = [];
      let seatNumber = 1;

      sectionCounts.forEach((sectionCount, sectionIndex) => {
        for (let index = 0; index < sectionCount; index += 1) {
          rowSeats.push({
            booking_schedule_id: scheduleId,
            row_label: rowLabel,
            seat_number: seatNumber,
            status: "available",
            user_selectable: false,
          });
          seatNumber += 1;
        }

        if (sectionCount > 0 && sectionIndex < sectionCounts.length - 1) {
          rowSeats.push({
            booking_schedule_id: scheduleId,
            row_label: rowLabel,
            seat_number: seatNumber,
            status: "space",
            user_selectable: false,
          });
          seatNumber += 1;
        }
      });

      return rowSeats;
    }
  );

  const { data: existing, error: lookupError } = await supabase
    .from("seats")
    .select("id, row_label, seat_number, status")
    .eq("booking_schedule_id", scheduleId);
  if (lookupError) throw lookupError;

  const expectedKeys = new Set(
    expectedSeats.map((seat) => `${seat.row_label}:${seat.seat_number}`)
  );
  const existingByKey = new Map(
    (existing || []).map((seat) => [
      `${seat.row_label}:${seat.seat_number}`,
      seat,
    ])
  );
  const obsoleteIds = (existing || [])
    .filter((seat) => !expectedKeys.has(`${seat.row_label}:${seat.seat_number}`))
    .map((seat) => seat.id);
  const layoutChanged =
    obsoleteIds.length > 0 ||
    expectedSeats.some((expectedSeat) => {
      const currentSeat = existingByKey.get(
        `${expectedSeat.row_label}:${expectedSeat.seat_number}`
      );
      if (!currentSeat) return false;
      return (currentSeat.status === "space") !==
        (expectedSeat.status === "space");
    });

  if (obsoleteIds.length > 0) {
    const { error } = await supabase
      .from("seats")
      .delete()
      .eq("booking_schedule_id", scheduleId)
      .in("id", obsoleteIds);
    if (error) throw error;
  }

  const missingSeats = expectedSeats.filter(
    (seat) => !existingByKey.has(`${seat.row_label}:${seat.seat_number}`)
  );
  if (missingSeats.length > 0) {
    const { error } = await supabase.from("seats").upsert(missingSeats, {
      onConflict: "booking_schedule_id,row_label,seat_number",
      ignoreDuplicates: true,
    });
    if (error) throw error;
  }

  const aisleKeys = new Set(
    expectedSeats
      .filter((seat) => seat.status === "space")
      .map((seat) => `${seat.row_label}:${seat.seat_number}`)
  );
  const newAisleIds: string[] = [];
  const reopenedSeatIds: string[] = [];

  existingByKey.forEach((seat, key) => {
    if (!expectedKeys.has(key)) return;
    if (aisleKeys.has(key) && (layoutChanged || seat.status !== "space")) {
      newAisleIds.push(seat.id);
    } else if (
      !aisleKeys.has(key) &&
      (layoutChanged || seat.status === "space")
    ) {
      reopenedSeatIds.push(seat.id);
    }
  });

  if (newAisleIds.length > 0) {
    const { error } = await supabase
      .from("seats")
      .update({ status: "space", user_id: null, user_selectable: false })
      .eq("booking_schedule_id", scheduleId)
      .in("id", newAisleIds);
    if (error) throw error;
  }

  if (reopenedSeatIds.length > 0) {
    const { error } = await supabase
      .from("seats")
      .update({ status: "available", user_id: null, user_selectable: false })
      .eq("booking_schedule_id", scheduleId)
      .in("id", reopenedSeatIds);
    if (error) throw error;
  }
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
