import unittest
import os
import hashlib
import secrets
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

    def test_move_guest_keeps_group_together_and_updates_draft(self):
        self.guests[2]["avoidGuestIds"] = []
        plan = {
            "pk": "event-1",
            "sk": "PLAN#LATEST",
            "id": "plan-1",
            "eventId": "event-1",
            "status": "DRAFT",
            "tables": [
                {"number": 1, "guests": [self.guests[0], self.guests[1]]},
                {"number": 2, "guests": [self.guests[2]]},
            ],
        }
        with patch.object(handler, "require_host", return_value=self.event), \
             patch.object(handler, "get_plan", return_value=plan), \
             patch.object(handler.TABLE, "put_item") as put_item:
            updated = handler.move_guests("event-1", ["a", "b"], 2, "A" * 43)
        self.assertEqual(updated["tables"][0]["guests"], [])
        self.assertEqual([guest["id"] for guest in updated["tables"][1]["guests"]], ["c", "a", "b"])
        put_item.assert_called_once()

    def test_move_guest_rejects_partial_group_move(self):
        plan = {
            "pk": "event-1",
            "sk": "PLAN#LATEST",
            "id": "plan-1",
            "eventId": "event-1",
            "status": "DRAFT",
            "tables": [
                {"number": 1, "guests": [self.guests[0], self.guests[1]]},
                {"number": 2, "guests": [self.guests[2]]},
            ],
        }
        with patch.object(handler, "require_host", return_value=self.event), \
             patch.object(handler, "get_plan", return_value=plan):
            with self.assertRaisesRegex(ValueError, "must be moved together"):
                handler.move_guests("event-1", ["a"], 2, "A" * 43)

    def test_move_uses_latest_group_preferences_not_plan_snapshot(self):
        plan = {
            "pk": "event-1",
            "sk": "PLAN#LATEST",
            "id": "plan-1",
            "eventId": "event-1",
            "status": "DRAFT",
            "tables": [
                {"number": 1, "guests": [dict(self.guests[0], groupName="")]},
                {"number": 2, "guests": [dict(self.guests[1], groupName="")]},
            ],
        }
        self.guests[1]["groupName"] = "Family"
        with patch.object(handler, "require_host", return_value=self.event), \
             patch.object(handler, "get_plan", return_value=plan):
            with self.assertRaisesRegex(ValueError, "must be moved together"):
                handler.move_guests("event-1", ["a"], 2, "A" * 43)


class AccessControlTests(unittest.TestCase):
    def test_host_token_must_match_stored_sha256_hash(self):
        token = secrets.token_urlsafe(32)
        stored = {"id": "event-1", "ownerTokenHash": hashlib.sha256(token.encode()).hexdigest()}
        with patch.object(handler, "get_event", return_value=stored):
            self.assertEqual(handler.require_host("event-1", token), stored)
            with self.assertRaisesRegex(ValueError, "Host access denied"):
                handler.require_host("event-1", secrets.token_urlsafe(32))

    def test_public_event_projection_does_not_expose_host_hash(self):
        item = {
            "id": "event-1",
            "ownerTokenHash": "private",
            "pk": "event-1",
            "sk": "META",
            "expiresAt": 123,
            "name": "Wedding",
        }
        self.assertEqual(handler.public_item(item), {"id": "event-1", "name": "Wedding"})

    def test_guest_portal_returns_only_one_guest_and_published_table(self):
        guest = {
            "id": "guest-1",
            "eventId": "event-1",
            "name": "Sam",
            "rsvpStatus": "ATTENDING",
            "inviteTokenHash": "secret-hash",
        }
        with patch.object(handler, "get_event", return_value={"name": "Wedding", "date": "2027-01-01"}), \
             patch.object(handler, "get_plan", return_value={
                 "status": "PUBLISHED",
                 "tables": [{"number": 4, "guests": [{"id": "guest-1"}]}],
             }):
            result = handler.guest_portal(guest)
        self.assertEqual(result["guestName"], "Sam")
        self.assertEqual(result["tableNumber"], 4)
        self.assertNotIn("inviteTokenHash", result)
        self.assertNotIn("guests", result)

    def test_invalid_rsvp_value_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "RSVP must be ATTENDING or DECLINED"):
            handler.submit_guest_rsvp({"rsvpStatus": "PENDING"}, "PENDING")

    def test_guest_token_is_looked_up_only_by_stored_hash(self):
        token = secrets.token_urlsafe(32)
        guest = {"id": "guest-1", "inviteTokenHash": hashlib.sha256(token.encode()).hexdigest()}
        with patch.object(handler.TABLE, "query", return_value={"Items": [guest]}) as query:
            self.assertEqual(handler.find_guest_by_token(token), guest)
        query.assert_called_once()
        self.assertNotIn(token, str(query.call_args))

    def test_rsvp_link_can_update_only_its_guest_record(self):
        guest = {"id": "guest-1", "eventId": "event-1", "rsvpStatus": "PENDING"}
        with patch.object(handler.TABLE, "put_item") as put_item, \
             patch.object(handler, "invalidate_plan"):
            updated = handler.submit_guest_rsvp(guest, "ATTENDING")
        self.assertEqual(updated["rsvpStatus"], "ATTENDING")
        put_item.assert_called_once()
        self.assertEqual(put_item.call_args.kwargs["Item"]["id"], "guest-1")

    def test_host_operations_reject_missing_access_token(self):
        with patch.object(handler, "get_event", return_value={
            "id": "event-1",
            "ownerTokenHash": hashlib.sha256(b"correct-token-that-is-at-least-32-bytes").hexdigest(),
        }):
            with self.assertRaisesRegex(ValueError, "Invalid access link"):
                handler.lambda_handler({
                    "info": {"fieldName": "getGuests"},
                    "arguments": {"eventId": "event-1"},
                }, None)


class GuestManagementTests(unittest.TestCase):
    def test_removing_guest_clears_other_guests_keep_apart_preferences(self):
        guest = {"id": "guest-1", "eventId": "event-1", "name": "Sam"}
        other = {
            "id": "guest-2",
            "eventId": "event-1",
            "avoidGuestIds": ["guest-1", "guest-3"],
        }
        with patch.object(handler, "require_host"), \
             patch.object(handler, "get_guest", return_value=guest), \
             patch.object(handler, "get_guests", return_value=[other]), \
             patch.object(handler, "get_plan", return_value=None), \
             patch.object(handler.TABLE, "delete_item"), \
             patch.object(handler.TABLE, "put_item") as put_item:
            handler.remove_guest("event-1", "guest-1", "A" * 43)
        put_item.assert_called_once()
        self.assertEqual(put_item.call_args.kwargs["Item"]["avoidGuestIds"], ["guest-3"])

    def test_publishing_rejects_latest_keep_apart_preference(self):
        event = {"tableCapacity": 3}
        first = {
            "id": "guest-1",
            "name": "Sam",
            "groupName": "",
            "avoidGuestIds": [],
            "rsvpStatus": "ATTENDING",
        }
        second = {
            "id": "guest-2",
            "name": "Alex",
            "groupName": "",
            "avoidGuestIds": ["guest-1"],
            "rsvpStatus": "ATTENDING",
        }
        plan = {
            "status": "DRAFT",
            "tables": [{
                "number": 1,
                "guests": [
                    dict(first),
                    {**second, "avoidGuestIds": []},
                ],
            }],
        }
        with patch.object(handler, "require_host", return_value=event), \
             patch.object(handler, "get_plan", return_value=plan), \
             patch.object(handler, "get_guests", return_value=[first, second]):
            with self.assertRaisesRegex(ValueError, "must sit apart"):
                handler.publish_plan("event-1", "A" * 43)


if __name__ == "__main__":
    unittest.main()
