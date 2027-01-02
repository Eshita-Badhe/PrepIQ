"""Unit tests for the dummy study plan generator (no Flask/DB required)."""

import unittest
from datetime import date, timedelta

from planner_utils import generate_dummy_plan

START = date(2027, 1, 4)


def tasks_of(plan):
    return [day["tasks"] for day in plan["days"]]


class TestGenerateDummyPlan(unittest.TestCase):
    def test_default_preferences_fill_seven_days(self):
        plan = generate_dummy_plan({}, start=START)
        self.assertEqual(tasks_of(plan), [["Study General for 2 hours"]] * 7)

    def test_dates_are_consecutive_iso_dates_from_start(self):
        # Crosses a leap day and a month end.
        plan = generate_dummy_plan({}, start=date(2028, 2, 26))
        self.assertEqual(
            [day["date"] for day in plan["days"]],
            [
                "2028-02-26",
                "2028-02-27",
                "2028-02-28",
                "2028-02-29",
                "2028-03-01",
                "2028-03-02",
                "2028-03-03",
            ],
        )

    def test_plan_starts_today_by_default(self):
        before = date.today()
        plan = generate_dummy_plan({})
        after = date.today()
        first = date.fromisoformat(plan["days"][0]["date"])
        last = date.fromisoformat(plan["days"][-1]["date"])
        # Two readings of today, so the test also passes at midnight.
        self.assertIn(first, (before, after))
        self.assertEqual(last - first, timedelta(days=6))

    def test_custom_focus_areas_rotate_across_the_week(self):
        plan = generate_dummy_plan(
            {"focusAreas": ["DSA", "OS", "DBMS"], "hoursPerDay": 3}, start=START
        )
        self.assertEqual(
            tasks_of(plan),
            [
                ["Study DSA for 3 hours"],
                ["Study OS for 3 hours"],
                ["Study DBMS for 3 hours"],
                ["Study DSA for 3 hours"],
                ["Study OS for 3 hours"],
                ["Study DBMS for 3 hours"],
                ["Study DSA for 3 hours"],
            ],
        )

    def test_more_focus_areas_than_days_uses_the_first_seven(self):
        areas = [f"Topic {n}" for n in range(1, 10)]
        plan = generate_dummy_plan({"focusAreas": areas}, start=START)
        self.assertEqual(
            tasks_of(plan), [[f"Study Topic {n} for 2 hours"] for n in range(1, 8)]
        )

    def test_each_preference_has_its_own_default(self):
        only_hours = generate_dummy_plan({"hoursPerDay": 1.5}, start=START)
        self.assertEqual(tasks_of(only_hours)[0], ["Study General for 1.5 hours"])
        only_focus = generate_dummy_plan({"focusAreas": ["OS"]}, start=START)
        self.assertEqual(tasks_of(only_focus)[0], ["Study OS for 2 hours"])

    def test_no_focus_areas_uses_general(self):
        for areas in ([], None):
            with self.subTest(focusAreas=areas):
                plan = generate_dummy_plan({"focusAreas": areas, "hoursPerDay": 3}, start=START)
                self.assertEqual(tasks_of(plan), [["Study General for 3 hours"]] * 7)

    def test_null_preferences_give_the_default_plan(self):
        self.assertEqual(
            generate_dummy_plan(None, start=START), generate_dummy_plan({}, start=START)
        )

    def test_same_input_gives_the_same_plan_and_is_not_changed(self):
        preferences = {"focusAreas": ["DSA", "OS"], "hoursPerDay": 2}
        first = generate_dummy_plan(preferences, start=START)
        self.assertEqual(generate_dummy_plan(preferences, start=START), first)
        self.assertEqual(preferences, {"focusAreas": ["DSA", "OS"], "hoursPerDay": 2})


if __name__ == "__main__":
    unittest.main()
