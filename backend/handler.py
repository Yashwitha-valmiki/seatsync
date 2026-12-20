import json
import hashlib
import hmac
import os
import secrets
import time
import uuid
from datetime import datetime, timezone

import boto3
from boto3.dynamodb.conditions import Key

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
DDB = boto3.client("dynamodb")
STEP_FUNCTIONS = boto3.client("stepfunctions")
RETENTION_DAYS = 730


def now():
    return datetime.now(timezone.utc).isoformat()


def with_expiry(item):
    item["expiresAt"] = int(time.time()) + RETENTION_DAYS * 24 * 60 * 60
    return item


def get_event(event_id):
    response = TABLE.get_item(Key={"pk": event_id, "sk": "META"})
    return response.get("Item")


def get_guest(event_id, guest_id):
    response = TABLE.get_item(Key={"pk": event_id, "sk": f"GUEST#{guest_id}"})
    return response.get("Item")


def get_guests(event_id):
    items = []
    response = TABLE.query(
        KeyConditionExpression=Key("pk").eq(event_id) & Key("sk").begins_with("GUEST#")
    )
    items.extend(response.get("Items", []))
    while response.get("LastEvaluatedKey"):
        response = TABLE.query(
            KeyConditionExpression=Key("pk").eq(event_id) & Key("sk").begins_with("GUEST#"),
            ExclusiveStartKey=response["LastEvaluatedKey"],
        )
        items.extend(response.get("Items", []))
    return items


def get_plan(event_id):
    response = TABLE.get_item(Key={"pk": event_id, "sk": "PLAN#LATEST"})
    return response.get("Item")


def invalidate_plan(event_id):
    plan = get_plan(event_id)
    if plan and plan.get("status") == "PUBLISHED":
        plan["status"] = "DRAFT"
        TABLE.put_item(Item=with_expiry(plan))


def token_hash(token):
    if not isinstance(token, str) or len(token) < 32 or len(token) > 256:
        raise ValueError("Invalid access link.")
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def public_item(item):
    if item is None:
        return None
    return {
        key: value for key, value in item.items()
        if key not in {"pk", "sk", "entity", "expiresAt", "ownerTokenHash", "inviteTokenHash"}
    }


def require_host(event_id, token):
    event = get_event(event_id)
    if not event or not hmac.compare_digest(
        str(event.get("ownerTokenHash", "")), token_hash(token)
    ):
        raise ValueError("Host access denied. Open your private host link to continue.")
    return event


def find_guest_by_token(token):
    response = TABLE.query(
        IndexName="byInviteToken",
        KeyConditionExpression=Key("inviteTokenHash").eq(token_hash(token)),
        Limit=2,
    )
    items = response.get("Items", [])
    if len(items) != 1:
        raise ValueError("This private RSVP link is invalid or has been replaced.")
    return items[0]


def guest_portal(guest):
    event = get_event(guest["eventId"])
    if not event:
        raise ValueError("This event is no longer available.")
    plan = get_plan(guest["eventId"])
    table_number = None
    published = bool(plan and plan.get("status") == "PUBLISHED")
    if published and guest.get("rsvpStatus") == "ATTENDING":
        for table in plan.get("tables", []):
            if any(seated.get("id") == guest["id"] for seated in table.get("guests", [])):
                table_number = table["number"]
                break
    return {
        "eventName": event["name"],
        "eventDate": event.get("date", ""),
        "guestName": guest["name"],
        "rsvpStatus": guest["rsvpStatus"],
        "tableNumber": table_number,
        "seatingPublished": published,
    }


def lambda_handler(event, context):
    if os.environ.get("SOLVER_MODE") == "true":
        return solve_seating(json.loads(event) if isinstance(event, str) else event)

    field = event.get("info", {}).get("fieldName", "")
    args = event.get("arguments", {})

    if field == "getEvent":
        require_host(args["id"], args.get("hostToken"))
        return public_item(get_event(args["id"]))
    if field == "getGuests":
        require_host(args["eventId"], args.get("hostToken"))
        return [public_item(guest) for guest in get_guests(args["eventId"])]
    if field == "getPlan":
        require_host(args["eventId"], args.get("hostToken"))
        return public_item(get_plan(args["eventId"]))
    if field == "getGuestPortal":
        return guest_portal(find_guest_by_token(args["token"]))
    if field == "createEvent":
        return public_item(create_event(args["input"], args.get("hostToken")))
    if field == "addGuest":
        return add_guest(args["input"], args.get("hostToken"))
    if field == "rotateGuestInvite":
        return rotate_guest_invite(args["eventId"], args["guestId"], args.get("hostToken"))
    if field == "updateGuest":
        return update_guest(args["input"], args.get("hostToken"))
    if field == "removeGuest":
        return remove_guest(args["eventId"], args["id"], args.get("hostToken"))
    if field == "moveGuests":
        return public_item(move_guests(
            args["eventId"], args["guestIds"], args["tableNumber"], args.get("hostToken")
        ))
    if field == "generatePlan":
        return public_item(generate_plan(args["eventId"], args.get("hostToken")))
    if field == "publishPlan":
        return public_item(publish_plan(args["eventId"], args.get("hostToken")))
    if field == "submitGuestRsvp":
        guest = find_guest_by_token(args["token"])
        guest = submit_guest_rsvp(guest, args["status"])
        return guest_portal(guest)
    raise ValueError(f"Unsupported GraphQL operation: {field}")


def create_event(data, host_token):
    hashed_host_token = token_hash(host_token)
    name = str(data.get("name", "")).strip()
    table_count = int(data.get("tableCount", 0))
    table_capacity = int(data.get("tableCapacity", 0))
    date = str(data.get("date", "")).strip()
    if not name or len(name) > 100:
        raise ValueError("Enter an event name between 1 and 100 characters.")
    if not (1 <= table_count <= 60 and 1 <= table_capacity <= 20):
        raise ValueError("Table count must be 1–60 and seats per table must be 1–20.")
    if table_count * table_capacity > 600:
        raise ValueError("An event can have up to 600 seats.")
    event_id = str(uuid.uuid4())
    item = with_expiry({
        "pk": event_id,
        "sk": "META",
        "entity": "EVENT",
        "id": event_id,
        "name": name,
        "date": date,
        "tableCount": table_count,
        "tableCapacity": table_capacity,
        "createdAt": now(),
        "ownerTokenHash": hashed_host_token,
    })
    TABLE.put_item(Item=item, ConditionExpression="attribute_not_exists(pk)")
    return item


def add_guest(data, host_token):
    event_id = data["eventId"]
    require_host(event_id, host_token)
    name = str(data.get("name", "")).strip()
    group_name = str(data.get("groupName") or "").strip()
    if not name or len(name) > 100:
        raise ValueError("Enter a guest name between 1 and 100 characters.")
    if len(group_name) > 60:
        raise ValueError("Group names can be up to 60 characters.")
    avoid_ids = list(dict.fromkeys(data.get("avoidGuestIds") or []))
    if len(avoid_ids) > 100:
        raise ValueError("A guest can have up to 100 keep-apart preferences.")
    if any(not get_guest(event_id, guest_id) for guest_id in avoid_ids):
        raise ValueError("Keep-apart preferences must refer to guests in this event.")
    guest_id = str(uuid.uuid4())
    invite_token = secrets.token_urlsafe(32)
    guest = with_expiry({
        "pk": event_id,
        "sk": f"GUEST#{guest_id}",
        "entity": "GUEST",
        "id": guest_id,
        "eventId": event_id,
        "name": name,
        "groupName": group_name,
        "avoidGuestIds": avoid_ids,
        "rsvpStatus": "PENDING",
        "inviteTokenHash": token_hash(invite_token),
        "createdAt": now(),
    })
    TABLE.put_item(Item=guest)
    invalidate_plan(event_id)
    return {**public_item(guest), "inviteToken": invite_token}


def rotate_guest_invite(event_id, guest_id, host_token):
    require_host(event_id, host_token)
    guest = get_guest(event_id, guest_id)
    if not guest:
        raise ValueError("Guest not found.")
    invite_token = secrets.token_urlsafe(32)
    guest["inviteTokenHash"] = token_hash(invite_token)
    TABLE.put_item(Item=with_expiry(guest))
    return {**public_item(guest), "inviteToken": invite_token}


def update_guest(data, host_token):
    event_id = data["eventId"]
    require_host(event_id, host_token)
    guest = get_guest(event_id, data["id"])
    if not guest:
        raise ValueError("Guest not found.")
    names = {
        "groupName": "groupName",
        "avoidGuestIds": "avoidGuestIds",
        "rsvpStatus": "rsvpStatus",
    }
    updates = {key: data[key] for key in names if key in data and data[key] is not None}
    if "groupName" in updates:
        updates["groupName"] = str(updates["groupName"]).strip()
        if len(updates["groupName"]) > 60:
            raise ValueError("Group names can be up to 60 characters.")
    if "rsvpStatus" in updates and updates["rsvpStatus"] not in {
        "PENDING", "ATTENDING", "DECLINED"
    }:
        raise ValueError("RSVP status must be PENDING, ATTENDING, or DECLINED.")
    if "avoidGuestIds" in updates:
        avoid_ids = list(dict.fromkeys(updates["avoidGuestIds"]))
        if guest_id := guest.get("id"):
            avoid_ids = [item for item in avoid_ids if item != guest_id]
        if len(avoid_ids) > 100 or any(not get_guest(event_id, item) for item in avoid_ids):
            raise ValueError("Keep-apart preferences must refer to guests in this event.")
        updates["avoidGuestIds"] = avoid_ids
    guest.update(updates)
    TABLE.put_item(Item=with_expiry(guest))
    invalidate_plan(event_id)
    return public_item(guest)


def remove_guest(event_id, guest_id, host_token):
    require_host(event_id, host_token)
    guest = get_guest(event_id, guest_id)
    if not guest:
        raise ValueError("Guest not found.")
    TABLE.delete_item(Key={"pk": event_id, "sk": f"GUEST#{guest_id}"})
    for other in get_guests(event_id):
        if guest_id in (other.get("avoidGuestIds") or []):
            other["avoidGuestIds"] = [
                item for item in other.get("avoidGuestIds", []) if item != guest_id
            ]
            TABLE.put_item(Item=with_expiry(other))
    plan = get_plan(event_id)
    if plan:
        for table in plan.get("tables", []):
            table["guests"] = [item for item in table["guests"] if item["id"] != guest_id]
        plan["status"] = "DRAFT"
        plan.pop("expiresAt", None)
        TABLE.put_item(Item=with_expiry(plan))
    return public_item(guest)


def generate_plan(event_id, host_token):
    require_host(event_id, host_token)
    execution = STEP_FUNCTIONS.start_sync_execution(
        stateMachineArn=os.environ["STATE_MACHINE_ARN"],
        input=json.dumps({"eventId": event_id}),
    )
    if execution["status"] != "SUCCEEDED":
        detail = execution.get("error") or execution.get("cause") or execution["status"]
        raise ValueError(f"Seating solver did not complete: {detail}")
    return json.loads(execution["output"])


def move_guests(event_id, guest_ids, table_number, host_token):
    event = require_host(event_id, host_token)
    plan = get_plan(event_id)
    if not plan or plan.get("status") != "DRAFT":
        raise ValueError("Generate a draft seating plan before moving guests.")
    table_number = int(table_number)
    if table_number < 1 or table_number > int(event["tableCount"]):
        raise ValueError("Choose a valid table.")
    ids = set(guest_ids)
    if not ids or len(ids) != len(guest_ids):
        raise ValueError("Select one or more guests to move.")
    current_guests = {guest["id"]: guest for guest in get_guests(event_id)}
    tables = plan.get("tables", [])
    located = {
        guest["id"]: (table, current_guests[guest["id"]])
        for table in tables
        for guest in table.get("guests", [])
        if guest["id"] in current_guests
        and current_guests[guest["id"]].get("rsvpStatus") != "DECLINED"
    }
    for table in tables:
        table["guests"] = [
            current_guests[guest["id"]]
            for guest in table.get("guests", [])
            if guest["id"] in current_guests
            and current_guests[guest["id"]].get("rsvpStatus") != "DECLINED"
        ]
    if not ids.issubset(located):
        raise ValueError("One or more selected guests are not in this seating plan.")
    selected = [
        located[guest_id][1]
        for table in tables
        for guest in table.get("guests", [])
        if guest["id"] in ids
        for guest_id in [guest["id"]]
    ]
    for index, first in enumerate(selected):
        for second in selected[index + 1:]:
            if (
                second["id"] in first.get("avoidGuestIds", [])
                or first["id"] in second.get("avoidGuestIds", [])
            ):
                raise ValueError(f"{first['name']} and {second['name']} must sit apart.")
    for guest in selected:
        group_name = (guest.get("groupName") or "").strip().casefold()
        if group_name:
            group_ids = {
                item["id"]
                for table in tables
                for item in table.get("guests", [])
                if (item.get("groupName") or "").strip().casefold() == group_name
            }
            if not group_ids.issubset(ids):
                raise ValueError("Guests in a group must be moved together.")
    target = next(table for table in tables if table["number"] == table_number)
    moving_ids = ids
    target_guest_ids = {
        guest["id"] for guest in target.get("guests", []) if guest["id"] not in moving_ids
    } | moving_ids
    if len(target_guest_ids) > int(event["tableCapacity"]):
        raise ValueError("That table does not have enough seats for everyone selected.")
    all_guests = current_guests
    for guest_id in moving_ids:
        guest = all_guests[guest_id]
        for other_id in target_guest_ids - moving_ids:
            other = all_guests[other_id]
            if other_id in guest.get("avoidGuestIds", []) or guest_id in other.get("avoidGuestIds", []):
                raise ValueError(f"{guest['name']} cannot sit with {other['name']}.")
    for table in tables:
        kept = [guest for guest in table.get("guests", []) if guest["id"] not in moving_ids]
        if table["number"] == table_number:
            table["guests"] = kept + selected
        else:
            table["guests"] = kept
    plan.pop("expiresAt", None)
    TABLE.put_item(Item=with_expiry(plan))
    return plan


def submit_guest_rsvp(guest, status):
    if status not in {"ATTENDING", "DECLINED"}:
        raise ValueError("RSVP must be ATTENDING or DECLINED.")
    guest["rsvpStatus"] = status
    TABLE.put_item(Item=with_expiry(guest))
    invalidate_plan(guest["eventId"])
    return guest


def publish_plan(event_id, host_token):
    event = require_host(event_id, host_token)
    plan = get_plan(event_id)
    if not plan:
        raise ValueError("Generate a seating plan before publishing it.")
    guests = get_guests(event_id)
    current_guests = {guest["id"]: guest for guest in guests}
    for table in plan.get("tables", []):
        table["guests"] = [
            current_guests[guest["id"]]
            for guest in table.get("guests", [])
            if guest["id"] in current_guests
            and current_guests[guest["id"]].get("rsvpStatus") != "DECLINED"
        ]
    seated_ids = [
        guest["id"]
        for table in plan.get("tables", [])
        for guest in table.get("guests", [])
    ]
    seated = {guest_id for guest_id in seated_ids}
    expected = {guest["id"] for guest in guests if guest["rsvpStatus"] != "DECLINED"}
    if len(seated_ids) != len(seated) or seated != expected:
        raise ValueError("Seat every non-declined guest exactly once before publishing the plan.")
    if any(len(table.get("guests", [])) > int(event["tableCapacity"]) for table in plan.get("tables", [])):
        raise ValueError("A table exceeds its seating capacity.")
    for table in plan.get("tables", []):
        table_guests = table.get("guests", [])
        for index, first in enumerate(table_guests):
            for second in table_guests[index + 1:]:
                if (
                    second["id"] in first.get("avoidGuestIds", [])
                    or first["id"] in second.get("avoidGuestIds", [])
                ):
                    raise ValueError(f"{first['name']} and {second['name']} must sit apart.")
    group_tables = {}
    for table in plan.get("tables", []):
        for guest in table.get("guests", []):
            group = (guest.get("groupName") or "").strip().casefold()
            if group:
                group_tables.setdefault(group, set()).add(table["number"])
    if any(len(table_numbers) > 1 for table_numbers in group_tables.values()):
        raise ValueError("Guests in a group must sit together before the plan can be published.")
    plan["status"] = "PUBLISHED"
    TABLE.put_item(Item=with_expiry(plan))
    return plan


def solve_seating(data):
    event_id = data["eventId"]
    event = get_event(event_id)
    if not event:
        raise ValueError("Event not found.")
    guests = [
        item for item in get_guests(event_id)
        if item.get("rsvpStatus") != "DECLINED"
    ]
    tables_count = int(event["tableCount"])
    capacity = int(event["tableCapacity"])
    total_capacity = tables_count * capacity
    if len(guests) > total_capacity:
        raise ValueError(
            f"There are {len(guests)} guests to seat, but the event has only "
            f"{total_capacity} seats. Increase table capacity before generating a plan."
        )

    groups = {}
    for guest in guests:
        group_name = (guest.get("groupName") or "").strip().casefold()
        unit_key = f"group:{group_name}" if group_name else f"guest:{guest['id']}"
        groups.setdefault(unit_key, []).append(guest)
    units = list(groups.values())
    for unit in units:
        if len(unit) > capacity:
            names = ", ".join(guest["name"] for guest in unit)
            raise ValueError(
                f"The group {names} has {len(unit)} guests, more than the "
                f"{capacity} seats at one table. Increase table capacity or split the group."
            )
        if any(
            second["id"] in first.get("avoidGuestIds", [])
            or first["id"] in second.get("avoidGuestIds", [])
            for index, first in enumerate(unit)
            for second in unit[index + 1:]
        ):
            names = ", ".join(guest["name"] for guest in unit)
            raise ValueError(
                f"The group {names} includes guests who must sit apart. Split the group "
                "or remove the keep-apart rule before generating a plan."
            )

    def conflicts(first, second):
        return any(
            other["id"] in guest.get("avoidGuestIds", [])
            or guest["id"] in other.get("avoidGuestIds", [])
            for guest in first for other in second
        )

    ordered = sorted(
        units,
        key=lambda unit: (
            -len(unit),
            -sum(
                1 for other in units if other is not unit and conflicts(unit, other)
            ),
            unit[0]["name"].casefold(),
        ),
    )
    tables = [[] for _ in range(tables_count)]
    nodes = 0
    node_limit = 150_000

    def search(index):
        nonlocal nodes
        nodes += 1
        if nodes > node_limit:
            return False
        if index == len(ordered):
            return True
        unit = ordered[index]
        candidates = [
            i for i, seated in enumerate(tables)
            if len(seated) + len(unit) <= capacity and not conflicts(unit, seated)
        ]
        candidates.sort(key=lambda i: (len(tables[i]), i))
        visited_empty = False
        for table_index in candidates:
            if not tables[table_index]:
                if visited_empty:
                    continue
                visited_empty = True
            tables[table_index].extend(unit)
            if search(index + 1):
                return True
            del tables[table_index][-len(unit):]
        return False

    if not search(0):
        if nodes > node_limit:
            raise ValueError(
                "This seating combination is too complex to solve automatically. "
                "Try splitting large groups or reducing keep-apart rules."
            )
        raise ValueError(
            "No seating plan satisfies every group, keep-apart rule, and table capacity. "
            "Adjust the constraints or add seats, then try again."
        )

    plan = {
        "pk": event_id,
        "sk": "PLAN#LATEST",
        "entity": "PLAN",
        "id": str(uuid.uuid4()),
        "eventId": event_id,
        "status": "DRAFT",
        "createdAt": now(),
        "conflicts": [],
        "tables": [
            {"number": index + 1, "guests": table}
            for index, table in enumerate(tables)
        ],
    }
    TABLE.put_item(Item=with_expiry(plan))
    plan.pop("pk")
    plan.pop("sk")
    plan.pop("entity")
    plan.pop("expiresAt")
    return plan
