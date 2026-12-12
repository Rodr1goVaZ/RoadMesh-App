type AppointmentTime = { status: string; scheduled_at: string };

export function isUpcoming(item: AppointmentTime, now: number) {
  return (item.status === "agendada" || item.status === "confirmada") && Date.parse(item.scheduled_at) > now;
}

// The API returns scheduled_at ascending. Show the most recent past entries first.
export function groupAppointments<T extends AppointmentTime>(items: readonly T[], now: number) {
  const upcoming: T[] = [];
  const past: T[] = [];
  for (const item of items) {
    (isUpcoming(item, now) ? upcoming : past).push(item);
  }
  return { upcoming, past: past.reverse() };
}
