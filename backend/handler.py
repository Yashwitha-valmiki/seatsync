import json
import os
import time
import uuid
from datetime import datetime, timezone

import boto3
from boto3.dynamodb.conditions import Key

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
DDB = boto3.client("dynamodb")
STEP_FUNCTIONS = boto3.client("stepfunctions")
RETENTION_DAYS = 90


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


def lambda_handler(event, context):
    if os.environ.get("SOLVER_MODE") == "true":
        return solve_seating(json.loads(event) if isinstance(event, str) else event)

    field = event.get("info", {}).get("fieldName", "")
    args = event.get("arguments", {})

    if field == "getEvent":
        return get_event(args["id"])
    if field == "getGuests":
        return get_guests(args["eventId"])
    if field == "getPlan":
        return get_plan(args["eventId"])
    if field == "createEvent":
        return create_event(args["input"])
    if field == "addGuest":
        return add_guest(args["input"])
    if field == "updateGuest":
        return update_guest(args["input"])
    if field == "removeGuest":
        return remove_guest(args["eventId"], args["id"])
    if field == "generatePlan":
        return generate_plan(args["eventId"])
    if field == "publishPlan":
        return publish_plan(args["eventId"])
    raise ValueError(f"Unsupported GraphQL operation: {field}")


def create_event(data):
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
    })
    TABLE.put_item(Item=item, ConditionExpression="attribute_not_exists(pk)")
    return item


def add_guest(data):
    event_id = data["eventId"]
    if not get_event(event_id):
        raise ValueError("Event not found.")
    name = str(data.get("name", "")).strip()
    group_name = str(data.get("groupName") or "").strip()
    if not name or len(name) > 100:
        raise ValueError("Enter a guest name between 1 and 100 characters.")
    if len(group_name) > 60:
        raise ValueError("Group names can be up to 60 characters.")
    guest_id = str(uuid.uuid4())
    guest = with_expiry({
        "pk": event_id,
        "sk": f"GUEST#{guest_id}",
        "entity": "GUEST",
        "id": guest_id,
        "eventId": event_id,
        "name": name,
        "groupName": group_name,
        "avoidGuestIds": list(data.get("avoidGuestIds") or []),
        "rsvpStatus": "PENDING",
        "createdAt": now(),
    })
    TABLE.put_item(Item=guest)
    return guest


def update_guest(data):
    event_id = data["eventId"]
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
    guest.update(updates)
    guest.pop("expiresAt", None)
    TABLE.put_item(Item=with_expiry(guest))
    return guest


def remove_guest(event_id, guest_id):
    guest = get_guest(event_id, guest_id)
    if not guest:
        raise ValueError("Guest not found.")
    TABLE.delete_item(Key={"pk": event_id, "sk": f"GUEST#{guest_id}"})
    plan = get_plan(event_id)
    if plan:
        for table in plan.get("tables", []):
            table["guests"] = [item for item in table["guests"] if item["id"] != guest_id]
        plan.pop("expiresAt", None)
        TABLE.put_item(Item=with_expiry(plan))
    return guest


def generate_plan(event_id):
    event = get_event(event_id)
    if not event:
        raise ValueError("Event not found.")
    execution = STEP_FUNCTIONS.start_sync_execution(
        stateMachineArn=os.environ["STATE_MACHINE_ARN"],
        input=json.dumps({"eventId": event_id}),
    )
    if execution["status"] != "SUCCEEDED":
        detail = execution.get("error") or execution.get("cause") or execution["status"]
        raise ValueError(f"Seating solver did not complete: {detail}")
    return json.loads(execution["output"])


def publish_plan(event_id):
    plan = get_plan(event_id)
    if not plan:
        raise ValueError("Generate a seating plan before publishing it.")
    plan["status"] = "PUBLISHED"
    plan.pop("expiresAt", None)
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
