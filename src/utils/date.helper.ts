export function getCurrentMonthRange() {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);

  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  const lastDay = new Date(
    Date.UTC(year, month + 1, 0)
  ).getUTCDate();

  const monthStr = String(month + 1).padStart(2, "0");

  return {
    fromDate: `${year}-${monthStr}-01`,
    toDate: `${year}-${monthStr}-${lastDay}`,
  };
}
const vnFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone:'Asia/Saigon',
    day:'2-digit',
    month:'2-digit',
    year:'numeric',
    hour:'2-digit',
    minute:'2-digit',
    second:'2-digit',
    hourCycle:'h23'
})

function formatDate(iso:string):string{
    const p = Object.fromEntries(vnFormatter.formatToParts(new Date(iso)).map((x)=> [x.type, x.value]))
    return `${p.day}-${p.month}-${p.year}`
}

export function formatDateOrEmpty(iso?: string): string {
  return iso ? formatDate(iso) : '';
}