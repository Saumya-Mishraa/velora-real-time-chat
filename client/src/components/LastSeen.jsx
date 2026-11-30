import React, { useEffect, useState } from "react";

// "Last seen 5m ago" that keeps itself true. The text used to be computed once
// at render time, so "just now" stayed "just now" until something unrelated
// re-rendered the page.
const format = (date, now) => {
  const diff = Math.max(0, (now - new Date(date).getTime()) / 1000);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(date).toLocaleString();
};

const LastSeen = ({ date, prefix = "Last seen " }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!date) return undefined;
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, [date]);
  if (!date) return null;
  return <>{prefix}{format(date, Math.max(now, new Date(date).getTime()))}</>;
};

export default LastSeen;
