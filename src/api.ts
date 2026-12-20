import { generateClient } from "aws-amplify/api";

export type RsvpStatus = "PENDING" | "ATTENDING" | "DECLINED";

export interface Guest {
  id: string;
  eventId: string;
  name: string;
  groupName: string;
  avoidGuestIds: string[];
  rsvpStatus: RsvpStatus;
}

export interface SeatingEvent {
  id: string;
  name: string;
  date: string;
  tableCount: number;
  tableCapacity: number;
  createdAt: string;
}

export interface SeatingTable {
  number: number;
  guests: Guest[];
}

export interface SeatingPlan {
  id: string;
  eventId: string;
  status: "DRAFT" | "PUBLISHED";
  createdAt: string;
  tables: SeatingTable[];
  conflicts: string[];
}

const endpoint = import.meta.env.VITE_APPSYNC_URL;
const apiKey = import.meta.env.VITE_APPSYNC_API_KEY;
const remote = Boolean(endpoint && apiKey);
const client = generateClient();
const storageKey = "seatsync-demo";
const activeEventKey = "seatsync-active-event";
const changedEvent = "seatsync-data-changed";

type MockState = {
  events: SeatingEvent[];
  guests: Guest[];
  plans: SeatingPlan[];
};

function readMock(): MockState {
  const saved = localStorage.getItem(storageKey);
  if (saved) return JSON.parse(saved) as MockState;
  return { events: [], guests: [], plans: [] };
}

function writeMock(state: MockState): void {
  localStorage.setItem(storageKey, JSON.stringify(state));
  window.dispatchEvent(new CustomEvent(changedEvent));
}

function makeId(): string {
  return crypto.randomUUID();
}

async function graph<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(endpoint!, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey! },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(`SeatSync API returned HTTP ${response.status}`);
  const result = (await response.json()) as {
    data?: Record<string, T>;
    errors?: { message: string }[];
  };
  if (result.errors?.length) throw new Error(result.errors.map((error) => error.message).join("; "));
  const value = result.data ? Object.values(result.data)[0] : undefined;
  if (value === undefined) throw new Error("The API returned no data.");
  return value;
}

export async function getEvent(eventId: string): Promise<SeatingEvent | null> {
  if (remote) {
    const query = `query GetEvent($id: ID!) { getEvent(id: $id) { id name date tableCount tableCapacity createdAt } }`;
    return graph<SeatingEvent | null>(query, { id: eventId });
  }
  return readMock().events.find((event) => event.id === eventId) ?? null;
}

export async function getGuests(eventId: string): Promise<Guest[]> {
  if (remote) {
    const query = `query GetGuests($eventId: ID!) { getGuests(eventId: $eventId) { id eventId name groupName avoidGuestIds rsvpStatus } }`;
    return graph<Guest[]>(query, { eventId });
  }
  return readMock().guests.filter((guest) => guest.eventId === eventId);
}

export async function getPlan(eventId: string): Promise<SeatingPlan | null> {
  if (remote) {
    const query = `query GetPlan($eventId: ID!) { getPlan(eventId: $eventId) { id eventId status createdAt conflicts tables { number guests { id eventId name groupName avoidGuestIds rsvpStatus } } } }`;
    return graph<SeatingPlan | null>(query, { eventId });
  }
  return readMock().plans.find((plan) => plan.eventId === eventId) ?? null;
}

export async function createEvent(input: Omit<SeatingEvent, "id" | "createdAt">): Promise<SeatingEvent> {
  if (remote) {
    const mutation = `mutation CreateEvent($input: CreateEventInput!) { createEvent(input: $input) { id name date tableCount tableCapacity createdAt } }`;
    return graph<SeatingEvent>(mutation, { input });
  }
  const state = readMock();
  const event: SeatingEvent = { ...input, id: makeId(), createdAt: new Date().toISOString() };
  state.events.unshift(event);
  writeMock(state);
  return event;
}

export async function addGuest(eventId: string, input: Pick<Guest, "name" | "groupName" | "avoidGuestIds">): Promise<Guest> {
  if (remote) {
    const mutation = `mutation AddGuest($input: GuestInput!) { addGuest(input: $input) { id eventId name groupName avoidGuestIds rsvpStatus } }`;
    return graph<Guest>(mutation, { input: { ...input, eventId } });
  }
  const state = readMock();
  const guest: Guest = { ...input, id: makeId(), eventId, rsvpStatus: "PENDING" };
  state.guests.push(guest);
  writeMock(state);
  return guest;
}

export async function updateGuest(eventId: string, guestId: string, input: Partial<Pick<Guest, "groupName" | "avoidGuestIds" | "rsvpStatus">>): Promise<Guest> {
  if (remote) {
    const mutation = `mutation UpdateGuest($input: UpdateGuestInput!) { updateGuest(input: $input) { id eventId name groupName avoidGuestIds rsvpStatus } }`;
    return graph<Guest>(mutation, { input: { id: guestId, eventId, ...input } });
  }
  const state = readMock();
  const guest = state.guests.find((item) => item.id === guestId);
  if (!guest) throw new Error("Guest not found.");
  Object.assign(guest, input);
  writeMock(state);
  return guest;
}

export async function removeGuest(eventId: string, guestId: string): Promise<void> {
  if (remote) {
    const mutation = `mutation RemoveGuest($eventId: ID!, $id: ID!) { removeGuest(eventId: $eventId, id: $id) { id eventId name groupName avoidGuestIds rsvpStatus } }`;
    await graph<Guest>(mutation, { eventId, id: guestId });
    return;
  }
  const state = readMock();
  state.guests = state.guests.filter((guest) => guest.id !== guestId);
  state.plans = state.plans.map((plan) => ({
    ...plan,
    tables: plan.tables.map((table) => ({
      ...table,
      guests: table.guests.filter((guest) => guest.id !== guestId),
    })),
  }));
  writeMock(state);
}

export async function generatePlan(eventId: string): Promise<SeatingPlan> {
  if (remote) {
    const mutation = `mutation GeneratePlan($eventId: ID!) { generatePlan(eventId: $eventId) { id eventId status createdAt conflicts tables { number guests { id eventId name groupName avoidGuestIds rsvpStatus } } } }`;
    return graph<SeatingPlan>(mutation, { eventId });
  }
  const event = await getEvent(eventId);
  if (!event) throw new Error("Event not found.");
  const attending = (await getGuests(eventId)).filter((guest) => guest.rsvpStatus !== "DECLINED");
  const tables = Array.from({ length: event.tableCount }, (_, index) => ({ number: index + 1, guests: [] as Guest[] }));
  const units = new Map<string, Guest[]>();
  for (const guest of attending) {
    const key = guest.groupName.trim() ? `group:${guest.groupName.trim().toLowerCase()}` : `guest:${guest.id}`;
    units.set(key, [...(units.get(key) ?? []), guest]);
  }
  const ordered = [...units.values()].sort((a, b) => b.length - a.length);
  for (const unit of ordered) {
    if (unit.some((guest, index) => unit.slice(index + 1).some((other) =>
      guest.avoidGuestIds.includes(other.id) || other.avoidGuestIds.includes(guest.id)))) {
      throw new Error(`The group ${unit.map((guest) => guest.name).join(", ")} includes guests who must sit apart. Split the group or remove the keep-apart rule before generating a plan.`);
    }
    const possible = tables
      .filter((table) => table.guests.length + unit.length <= event.tableCapacity)
      .filter((table) => !unit.some((guest) => table.guests.some((seated) =>
        guest.avoidGuestIds.includes(seated.id) || seated.avoidGuestIds.includes(guest.id))))
      .sort((a, b) => a.guests.length - b.guests.length);
    if (!possible.length) {
      throw new Error(`Could not seat ${unit.map((guest) => guest.name).join(", ")} within the table capacities and avoid-together rules. Adjust the constraints or capacity and try again.`);
    }
    possible[0].guests.push(...unit);
  }
  const plan: SeatingPlan = {
    id: makeId(),
    eventId,
    status: "DRAFT",
    createdAt: new Date().toISOString(),
    tables,
    conflicts: [],
  };
  const state = readMock();
  state.plans = [plan, ...state.plans.filter((item) => item.eventId !== eventId)];
  writeMock(state);
  return plan;
}

export async function publishPlan(eventId: string): Promise<SeatingPlan> {
  if (remote) {
    const mutation = `mutation PublishPlan($eventId: ID!) { publishPlan(eventId: $eventId) { id eventId status createdAt conflicts tables { number guests { id eventId name groupName avoidGuestIds rsvpStatus } } } }`;
    return graph<SeatingPlan>(mutation, { eventId });
  }
  const plan = await getPlan(eventId);
  if (!plan) throw new Error("Generate a seating plan before publishing it.");
  const published = { ...plan, status: "PUBLISHED" as const };
  const state = readMock();
  state.plans = [published, ...state.plans.filter((item) => item.eventId !== eventId)];
  writeMock(state);
  return published;
}

export function watchEvent(eventId: string, onChange: () => void): () => void {
  if (!remote) {
    window.addEventListener(changedEvent, onChange);
    return () => window.removeEventListener(changedEvent, onChange);
  }
  const guestSub = client.graphql({
    query: `subscription GuestUpdates($eventId: ID!) { onGuestChanged(eventId: $eventId) { id eventId } }`,
    variables: { eventId },
  });
  const planSub = client.graphql({
    query: `subscription PlanUpdates($eventId: ID!) { onPlanChanged(eventId: $eventId) { id eventId } }`,
    variables: { eventId },
  });
  const subscriptions = [guestSub, planSub].flatMap((subscription) =>
    "subscribe" in subscription
      ? [subscription.subscribe({ next: onChange, error: (error: Error) => console.error("Live updates disconnected.", error) })]
      : [],
  );
  return () => subscriptions.forEach((subscription) => subscription.unsubscribe());
}

export const isAwsConnected = remote;
export const getActiveEventId = (): string | null => localStorage.getItem(activeEventKey);
export const setActiveEventId = (id: string): void => localStorage.setItem(activeEventKey, id);
export const getRsvpUrl = (eventId: string): string => `${window.location.origin}${window.location.pathname}?event=${encodeURIComponent(eventId)}#rsvp`;
