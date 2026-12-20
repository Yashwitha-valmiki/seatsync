import unittest
import os
from unittest.mock import patch

os.environ.setdefault("AWS_DEFAULT_REGION", "us-east-1")
os.environ.setdefault("TABLE_NAME", "seatsync-test")

import handler


class SeatingSolverTests(unittest.TestCase):
    def setUp(self):
        self.event = {
            "id": "event-1",
            "tableCount": 2,
            "tableCapacity": 3,
        }
        self.guests = [
            {"id": "a", "eventId": "event-1", "name": "A", "groupName": "Family", "avoidGuestIds": [], "rsvpStatus": "ATTENDING"},
            {"id": "b", "eventId": "event-1", "name": "B", "groupName": "Family", "avoidGuestIds": [], "rsvpStatus": "PENDING"},
            {"id": "c", "eventId": "event-1", "name": "C", "groupName": "", "avoidGuestIds": ["a"], "rsvpStatus": "ATTENDING"},
            {"id": "d", "eventId": "event-1", "name": "D", "groupName": "", "avoidGuestIds": [], "rsvpStatus": "DECLINED"},
        ]
        self.patches = [
            patch.object(handler, "get_event", return_value=self.event),
            patch.object(handler, "get_guests", return_value=self.guests),
            patch.object(handler.TABLE, "put_item"),
        ]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in self.patches:
            item.stop()

    def test_keeps_groups_together_and_apart_guests_separated(self):
        plan = handler.solve_seating({"eventId": "event-1"})
        a_table = next(table for table in plan["tables"] if any(guest["id"] == "a" for guest in table["guests"]))
        b_table = next(table for table in plan["tables"] if any(guest["id"] == "b" for guest in table["guests"]))
        c_table = next(table for table in plan["tables"] if any(guest["id"] == "c" for guest in table["guests"]))
        self.assertEqual(a_table["number"], b_table["number"])
        self.assertNotEqual(a_table["number"], c_table["number"])
        self.assertFalse(any(guest["id"] == "d" for table in plan["tables"] for guest in table["guests"]))

    def test_rejects_group_larger_than_one_table(self):
        self.event["tableCount"] = 3
        self.event["tableCapacity"] = 1
        with self.assertRaisesRegex(ValueError, "more than the 1 seats"):
            handler.solve_seating({"eventId": "event-1"})

    def test_rejects_total_guest_over_capacity(self):
        self.event["tableCount"] = 1
        self.event["tableCapacity"] = 2
        self.guests[:] = [guest for guest in self.guests if guest["rsvpStatus"] != "DECLINED"]
        with self.assertRaisesRegex(ValueError, "only 2 seats"):
            handler.solve_seating({"eventId": "event-1"})

    def test_rejects_group_with_internal_keep_apart_rule(self):
        self.guests[1]["avoidGuestIds"] = ["a"]
        with self.assertRaisesRegex(ValueError, "includes guests who must sit apart"):
            handler.solve_seating({"eventId": "event-1"})


if __name__ == "__main__":
    unittest.main()
