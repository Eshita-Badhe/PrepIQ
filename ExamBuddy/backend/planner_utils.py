"""Pure helper for the placeholder seven-day study plan."""

from datetime import date, timedelta


def generate_dummy_plan(preferences, start=None):
    """Return a seven-day plan that rotates focus areas, starting today unless start is given.

    Missing, null or empty preferences and focus areas fall back to the defaults.
    """
    start = date.today() if start is None else start
    preferences = preferences or {}
    focus = preferences.get("focusAreas") or ["General"]
    hours = preferences.get("hoursPerDay", 2)
    days = []
    for i in range(7):
        d = start + timedelta(days=i)
        topic = focus[i % len(focus)]
        days.append({
            "date": d.isoformat(),
            "tasks": [f"Study {topic} for {hours} hours"]
        })
    return {"days": days}
