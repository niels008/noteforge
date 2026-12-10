// Calendar-date helpers. Dates are "YYYY-MM-DD" strings and times "HH:MM" strings with no time zone,
// matching what the backend stores, so "Friday 9:00" means the same on every device.

export const pad = (n) => String(n).padStart(2, "0");
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function parseYmd(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

// Whole days from a to b (b - a). Uses UTC so daylight-saving changes cannot add or drop an hour.
export function diffDays(a, b) {
  const A = parseYmd(a), B = parseYmd(b);
  return Math.round((Date.UTC(B.getFullYear(), B.getMonth(), B.getDate()) - Date.UTC(A.getFullYear(), A.getMonth(), A.getDate())) / 86400000);
}

export const weekdayIndex = (s) => parseYmd(s).getDay();
export const weekdayName = (s) => WEEKDAYS[weekdayIndex(s)];
export const weekdayShort = (s) => weekdayName(s).slice(0, 3);
export const monthShort = (s) => MONTHS[parseYmd(s).getMonth()];
export const dayOfMonth = (s) => parseYmd(s).getDate();

// First day of the week containing `s`; weeks start on Monday unless told otherwise (0 = Sunday).
export function startOfWeek(s, weekStart = 1) {
  return addDays(s, -((weekdayIndex(s) - weekStart + 7) % 7));
}

// "Thu, Oct 29"
export const shortDate = (s) => `${weekdayShort(s)}, ${monthShort(s)} ${dayOfMonth(s)}`;

// Heading for a day relative to today: Today, Tomorrow, a weekday name this week, else "Sat, Oct 31".
export function dayLabel(s, today) {
  const n = diffDays(today, s);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n > 1 && n < 7) return weekdayName(s);
  return shortDate(s);
}

// "07:30" -> "7:30". Times are shown without a leading zero.
export const timeLabel = (t) => (t ? t.replace(/^0/, "") : "");
export const toMinutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const fromMinutes = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

// Weeks (arrays of 7 dates) covering a month, padded with days from the neighbouring months.
export function monthGrid(year, month, weekStart = 1) {
  const first = ymd(new Date(year, month, 1));
  const last = ymd(new Date(year, month + 1, 0));
  const weeks = [];
  let day = startOfWeek(first, weekStart);
  while (day <= last) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
    day = addDays(day, 7);
  }
  return weeks;
}

export function monthTitle(year, month) {
  return `${new Date(year, month, 1).toLocaleString("en", { month: "long" })} ${year}`;
}

// Is this due date and time already past, relative to `now`? A date with no time counts as the whole day.
export function isOverdue(due, time, now = new Date()) {
  if (!due) return false;
  const today = ymd(now);
  if (due < today) return true;
  if (due > today) return false;
  return time ? toMinutes(time) < now.getHours() * 60 + now.getMinutes() : false;
}

// "1d left" / "18h left" for something due in the future, else null.
export function timeLeft(due, time, now = new Date()) {
  if (!due) return null;
  const end = parseYmd(due);
  if (time) end.setHours(Number(time.slice(0, 2)), Number(time.slice(3, 5)));
  else end.setHours(23, 59);
  const ms = end - now;
  if (ms <= 0) return null;
  const hours = Math.floor(ms / 3600000);
  if (!time) {
    const days = diffDays(ymd(now), due);
    return days > 0 ? `${days}d left` : null; // due today without a time: nothing useful to say
  }
  return hours >= 24 ? `${Math.floor(hours / 24)}d left` : `${Math.max(1, hours)}h left`;
}
