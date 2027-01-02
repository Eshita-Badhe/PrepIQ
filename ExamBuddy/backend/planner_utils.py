"""Pure helper for the placeholder seven-day study plan."""

from datetime import date, timedelta


def generate_dummy_plan(preferences, start=None):
    """Return a seven-day plan that rotates focus areas, starting today unless start is given."""
    start = date.today() if start is None else start
    focus = preferences.get("focusAreas", ["General"])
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
