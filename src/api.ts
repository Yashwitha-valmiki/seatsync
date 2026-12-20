export type RsvpStatus = "PENDING" | "ATTENDING" | "DECLINED";

export interface Guest {
  id: string;
  eventId: string;
  name: string;
  groupName: string;
  avoidGuestIds: string[];
  rsvpStatus: RsvpStatus;
  inviteToken?: string;
}

export interface SeatingEvent {
  id: string;
  name: string;
  date: string;
  tableCount: number;
  tableCapacity: number;
  createdAt: string;
}

export interface GuestPortal {
  eventName: string;
  eventDate: string;
  guestName: string;
  rsvpStatus: RsvpStatus;
  tableNumber: number | null;
  seatingPublished: boolean;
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
}

const endpoint = import.meta.env.VITE_APPSYNC_URL;
const apiKey = import.meta.env.VITE_APPSYNC_API_KEY;
const remote = Boolean(endpoint && apiKey);
const localDemoMode = !import.meta.env.PROD || import.meta.env.VITE_APP_MODE === "demo";
const storageKey = "seatsync-demo";
const activeEventKey = "seatsync-active-event";
const changedEvent = "seatsync-data-changed";

type MockState = {
  events: (SeatingEvent & { ownerTokenHash: string })[];
  guests: (Guest & { inviteTokenHash: string })[];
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

function invalidateMockPlan(state: MockState, eventId: string): void {
  state.plans = state.plans.map((plan) =>
    plan.eventId === eventId && plan.status === "PUBLISHED"
      ? { ...plan, status: "DRAFT" }
      : plan,
  );
}

function makeId(): string {
  return crypto.randomUUID();
}

export function createSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validateSecret(secret: string): void {
  if (!remote && !localDemoMode) {
    throw new Error("The AWS backend is not configured. Add the AppSync URL and API key in the hosting environment.");
  }
  if (typeof secret !== "string" || secret.length < 32 || secret.length > 256) {
    throw new Error("This private access link is invalid or has been replaced.");
  }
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

async function requireMockHost(eventId: string, hostToken: string): Promise<SeatingEvent & { ownerTokenHash: string }> {
  validateSecret(hostToken);
  const event = readMock().events.find((item) => item.id === eventId);
  const suppliedHash = await hashSecret(hostToken);
  if (!event || event.ownerTokenHash !== suppliedHash) {
    throw new Error("Host access denied. Open your private host link to continue.");
  }
  return event;
}

export async function getEvent(eventId: string, hostToken: string): Promise<SeatingEvent | null> {
  validateSecret(hostToken);
  if (remote) {
    const query = `query GetEvent($id: ID!, $hostToken: String!) { getEvent(id: $id, hostToken: $hostToken) { id name date tableCount tableCapacity createdAt } }`;
    return graph<SeatingEvent | null>(query, { id: eventId, hostToken });
  }
  try {
    return await requireMockHost(eventId, hostToken);
  } catch (error) {
    if (error instanceof Error && error.message.includes("access denied")) return null;
    throw error;
  }
}

export async function getGuests(eventId: string, hostToken: string): Promise<Guest[]> {
  validateSecret(hostToken);
  if (remote) {
    const query = `query GetGuests($eventId: ID!, $hostToken: String!) { getGuests(eventId: $eventId, hostToken: $hostToken) { id eventId name groupName avoidGuestIds rsvpStatus } }`;
    return graph<Guest[]>(query, { eventId, hostToken });
  }
  await requireMockHost(eventId, hostToken);
  return readMock().guests.filter((guest) => guest.eventId === eventId);
}

export async function getPlan(eventId: string, hostToken: string): Promise<SeatingPlan | null> {
  validateSecret(hostToken);
  if (remote) {
    const query = `query GetPlan($eventId: ID!, $hostToken: String!) { getPlan(eventId: $eventId, hostToken: $hostToken) { id eventId status createdAt tables { number guests { id eventId name groupName avoidGuestIds rsvpStatus } } } }`;
    return graph<SeatingPlan | null>(query, { eventId, hostToken });
  }
  await requireMockHost(eventId, hostToken);
  return readMock().plans.find((plan) => plan.eventId === eventId) ?? null;
}

export async function createEvent(input: Omit<SeatingEvent, "id" | "createdAt">, hostToken: string): Promise<SeatingEvent> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation CreateEvent($input: CreateEventInput!, $hostToken: String!) { createEvent(input: $input, hostToken: $hostToken) { id name date tableCount tableCapacity createdAt } }`;
    return graph<SeatingEvent>(mutation, { input, hostToken });
  }
  const state = readMock();
  const event = {
    ...input,
    id: makeId(),
    createdAt: new Date().toISOString(),
    ownerTokenHash: await hashSecret(hostToken),
  };
  state.events.unshift(event);
  writeMock(state);
  const { ownerTokenHash: _ownerTokenHash, ...publicEvent } = event;
  return publicEvent;
}

export async function addGuest(eventId: string, hostToken: string, input: Pick<Guest, "name" | "groupName" | "avoidGuestIds">): Promise<Guest> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation AddGuest($input: GuestInput!, $hostToken: String!) { addGuest(input: $input, hostToken: $hostToken) { id eventId name groupName avoidGuestIds rsvpStatus inviteToken } }`;
    return graph<Guest>(mutation, { input: { ...input, eventId }, hostToken });
  }
  await requireMockHost(eventId, hostToken);
  const state = readMock();
  const inviteToken = createSecret();
  const guest: Guest & { inviteTokenHash: string } = {
    ...input,
    id: makeId(),
    eventId,
    rsvpStatus: "PENDING",
    inviteTokenHash: await hashSecret(inviteToken),
  };
  state.guests.push(guest);
  invalidateMockPlan(state, eventId);
  writeMock(state);
  return { ...guest, inviteToken };
}

export async function rotateGuestInvite(eventId: string, guestId: string, hostToken: string): Promise<Guest> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation RotateGuestInvite($eventId: ID!, $guestId: ID!, $hostToken: String!) { rotateGuestInvite(eventId: $eventId, guestId: $guestId, hostToken: $hostToken) { id eventId name groupName avoidGuestIds rsvpStatus inviteToken } }`;
    return graph<Guest>(mutation, { eventId, guestId, hostToken });
  }
  await requireMockHost(eventId, hostToken);
  const state = readMock();
  const guest = state.guests.find((item) => item.id === guestId && item.eventId === eventId);
  if (!guest) throw new Error("Guest not found.");
  const inviteToken = createSecret();
  guest.inviteTokenHash = await hashSecret(inviteToken);
  writeMock(state);
  return { ...guest, inviteToken };
}

export async function updateGuest(eventId: string, guestId: string, hostToken: string, input: Partial<Pick<Guest, "groupName" | "avoidGuestIds" | "rsvpStatus">>): Promise<Guest> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation UpdateGuest($input: UpdateGuestInput!, $hostToken: String!) { updateGuest(input: $input, hostToken: $hostToken) { id eventId name groupName avoidGuestIds rsvpStatus } }`;
    return graph<Guest>(mutation, { input: { id: guestId, eventId, ...input }, hostToken });
  }
  await requireMockHost(eventId, hostToken);
  const state = readMock();
  const guest = state.guests.find((item) => item.id === guestId && item.eventId === eventId);
  if (!guest) throw new Error("Guest not found.");
  Object.assign(guest, input);
  invalidateMockPlan(state, eventId);
  writeMock(state);
  return guest;
}

export async function removeGuest(eventId: string, guestId: string, hostToken: string): Promise<void> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation RemoveGuest($eventId: ID!, $id: ID!, $hostToken: String!) { removeGuest(eventId: $eventId, id: $id, hostToken: $hostToken) { id } }`;
    await graph<Guest>(mutation, { eventId, id: guestId, hostToken });
    return;
  }
  await requireMockHost(eventId, hostToken);
  const state = readMock();
  state.guests = state.guests.filter((guest) => guest.id !== guestId);
  state.guests.forEach((guest) => {
    guest.avoidGuestIds = guest.avoidGuestIds.filter((id) => id !== guestId);
  });
  state.plans = state.plans.map((plan) => ({
    ...plan,
    status: plan.eventId === eventId ? "DRAFT" : plan.status,
    tables: plan.tables.map((table) => ({
      ...table,
      guests: table.guests.filter((guest) => guest.id !== guestId),
    })),
  }));
  writeMock(state);
}

export async function generatePlan(eventId: string, hostToken: string): Promise<SeatingPlan> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation GeneratePlan($eventId: ID!, $hostToken: String!) { generatePlan(eventId: $eventId, hostToken: $hostToken) { id eventId status createdAt tables { number guests { id eventId name groupName avoidGuestIds rsvpStatus } } } }`;
    return graph<SeatingPlan>(mutation, { eventId, hostToken });
  }
  const event = await requireMockHost(eventId, hostToken);
  const attending = readMock().guests.filter((guest) => guest.eventId === eventId && guest.rsvpStatus !== "DECLINED");
  const tables = Array.from({ length: event.tableCount }, (_, index) => ({ number: index + 1, guests: [] as Guest[] }));
  if (attending.length > event.tableCount * event.tableCapacity) {
    throw new Error(`There are ${attending.length} guests to seat, but the event has only ${event.tableCount * event.tableCapacity} seats. Increase table capacity before generating a plan.`);
  }
  const units = new Map<string, Guest[]>();
  for (const guest of attending) {
    const key = guest.groupName.trim() ? `group:${guest.groupName.trim().toLowerCase()}` : `guest:${guest.id}`;
    units.set(key, [...(units.get(key) ?? []), guest]);
  }
  const groupedUnits = [...units.values()];
  for (const unit of groupedUnits) {
    if (unit.length > event.tableCapacity) {
      throw new Error(`The group ${unit.map((guest) => guest.name).join(", ")} has more guests than the ${event.tableCapacity} seats at one table. Increase capacity or split the group.`);
    }
    if (unit.some((guest, index) => unit.slice(index + 1).some((other) =>
      guest.avoidGuestIds.includes(other.id) || other.avoidGuestIds.includes(guest.id)))) {
      throw new Error(`The group ${unit.map((guest) => guest.name).join(", ")} includes guests who must sit apart. Split the group or remove the keep-apart rule before generating a plan.`);
    }
  }
  const conflicts = (first: Guest[], second: Guest[]) =>
    first.some((guest) => second.some((other) =>
      guest.avoidGuestIds.includes(other.id) || other.avoidGuestIds.includes(guest.id)));
  const conflictDegree = new Map(
    groupedUnits.map((unit) => [
      unit,
      groupedUnits.filter((other) => other !== unit && conflicts(unit, other)).length,
    ]),
  );
  const ordered = groupedUnits.sort((a, b) =>
    b.length - a.length
      || (conflictDegree.get(b) ?? 0) - (conflictDegree.get(a) ?? 0)
      || a[0].name.localeCompare(b[0].name));
  let nodes = 0;
  const nodeLimit = 150_000;
  const search = (index: number): boolean => {
    nodes += 1;
    if (nodes > nodeLimit) return false;
    if (index === ordered.length) return true;
    const unit = ordered[index];
    const candidates = tables
      .filter((table) => table.guests.length + unit.length <= event.tableCapacity && !conflicts(unit, table.guests))
      .sort((a, b) => a.guests.length - b.guests.length || a.number - b.number);
    let visitedEmpty = false;
    for (const table of candidates) {
      if (table.guests.length === 0) {
        if (visitedEmpty) continue;
        visitedEmpty = true;
      }
      table.guests.push(...unit);
      if (search(index + 1)) return true;
      table.guests.splice(-unit.length, unit.length);
    }
    return false;
  };
  if (!search(0)) {
    if (nodes > nodeLimit) {
      throw new Error("This seating combination is too complex to solve automatically. Try splitting large groups or reducing keep-apart rules.");
    }
    throw new Error("No seating plan satisfies every group, keep-apart rule, and table capacity. Adjust the constraints or add seats, then try again.");
  }
  const plan: SeatingPlan = {
    id: makeId(),
    eventId,
    status: "DRAFT",
    createdAt: new Date().toISOString(),
    tables,
  };
  const state = readMock();
  state.plans = [plan, ...state.plans.filter((item) => item.eventId !== eventId)];
  writeMock(state);
  return plan;
}

export async function moveGuests(eventId: string, guestIds: string[], tableNumber: number, hostToken: string): Promise<SeatingPlan> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation MoveGuests($eventId: ID!, $guestIds: [ID!]!, $tableNumber: Int!, $hostToken: String!) { moveGuests(eventId: $eventId, guestIds: $guestIds, tableNumber: $tableNumber, hostToken: $hostToken) { id eventId status createdAt tables { number guests { id eventId name groupName avoidGuestIds rsvpStatus } } } }`;
    return graph<SeatingPlan>(mutation, { eventId, guestIds, tableNumber, hostToken });
  }
  const event = await requireMockHost(eventId, hostToken);
  const state = readMock();
  const plan = state.plans.find((item) => item.eventId === eventId);
  if (!plan || plan.status !== "DRAFT") throw new Error("Generate a draft seating plan before moving guests.");
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > event.tableCount) {
    throw new Error("Choose a valid table.");
  }
  const currentGuests = new Map(
    state.guests
      .filter((guest) => guest.eventId === eventId && guest.rsvpStatus !== "DECLINED")
      .map((guest) => [guest.id, guest]),
  );
  for (const table of plan.tables) {
    table.guests = table.guests.flatMap((snapshot) => {
      const guest = currentGuests.get(snapshot.id);
      return guest ? [guest] : [];
    });
  }
  const selectedIds = new Set(guestIds);
  const source = plan.tables.flatMap((table) => table.guests);
  const selected = source.filter((guest) => selectedIds.has(guest.id));
  if (!selected.length || selected.length !== selectedIds.size) throw new Error("One or more selected guests are not in the draft plan.");
  for (let index = 0; index < selected.length; index += 1) {
    for (const other of selected.slice(index + 1)) {
      if (selected[index].avoidGuestIds.includes(other.id) || other.avoidGuestIds.includes(selected[index].id)) {
        throw new Error(`${selected[index].name} and ${other.name} must sit apart.`);
      }
    }
  }
  for (const guest of selected) {
    const group = guest.groupName.trim().toLowerCase();
    if (group && source.some((other) => other.groupName.trim().toLowerCase() === group && !selectedIds.has(other.id))) {
      throw new Error("Guests in a group must be moved together.");
    }
  }
  const target = plan.tables.find((table) => table.number === tableNumber);
  if (!target || target.guests.filter((guest) => !selectedIds.has(guest.id)).length + selected.length > event.tableCapacity) {
    throw new Error("That table does not have enough seats for everyone selected.");
  }
  for (const guest of selected) {
    for (const other of target.guests.filter((item) => !selectedIds.has(item.id))) {
      if (guest.avoidGuestIds.includes(other.id) || other.avoidGuestIds.includes(guest.id)) {
        throw new Error(`${guest.name} cannot sit with ${other.name}.`);
      }
    }
  }
  for (const table of plan.tables) table.guests = table.guests.filter((guest) => !selectedIds.has(guest.id));
  target.guests.push(...selected);
  writeMock(state);
  return plan;
}

export async function publishPlan(eventId: string, hostToken: string): Promise<SeatingPlan> {
  validateSecret(hostToken);
  if (remote) {
    const mutation = `mutation PublishPlan($eventId: ID!, $hostToken: String!) { publishPlan(eventId: $eventId, hostToken: $hostToken) { id eventId status createdAt tables { number guests { id eventId name groupName avoidGuestIds rsvpStatus } } } }`;
    return graph<SeatingPlan>(mutation, { eventId, hostToken });
  }
  await requireMockHost(eventId, hostToken);
  const state = readMock();
  const plan = state.plans.find((item) => item.eventId === eventId);
  if (!plan) throw new Error("Generate a seating plan before publishing it.");
  const event = state.events.find((item) => item.id === eventId);
  if (!event) throw new Error("Event not found.");
  const currentGuests = new Map(
    state.guests
      .filter((guest) => guest.eventId === eventId)
      .map((guest) => [guest.id, guest]),
  );
  for (const table of plan.tables) {
    table.guests = table.guests.flatMap((snapshot) => {
      const guest = currentGuests.get(snapshot.id);
      return guest && guest.rsvpStatus !== "DECLINED" ? [guest] : [];
    });
  }
  const seated = plan.tables.flatMap((table) => table.guests.map((guest) => guest.id));
  const expected = state.guests.filter((guest) => guest.eventId === eventId && guest.rsvpStatus !== "DECLINED").map((guest) => guest.id);
  if (new Set(seated).size !== seated.length || seated.length !== expected.length || expected.some((id) => !seated.includes(id))) {
    throw new Error("Seat every non-declined guest exactly once before publishing the plan.");
  }
  if (plan.tables.some((table) => table.guests.length > event.tableCapacity)) {
    throw new Error("A table exceeds its seating capacity.");
  }
  for (const table of plan.tables) {
    for (let index = 0; index < table.guests.length; index += 1) {
      for (const other of table.guests.slice(index + 1)) {
        if (table.guests[index].avoidGuestIds.includes(other.id) || other.avoidGuestIds.includes(table.guests[index].id)) {
          throw new Error(`${table.guests[index].name} and ${other.name} must sit apart.`);
        }
      }
    }
  }
  const groupTables = new Map<string, Set<number>>();
  for (const table of plan.tables) {
    for (const guest of table.guests) {
      const group = guest.groupName.trim().toLowerCase();
      if (group) {
        const numbers = groupTables.get(group) ?? new Set<number>();
        numbers.add(table.number);
        groupTables.set(group, numbers);
      }
    }
  }
  if ([...groupTables.values()].some((numbers) => numbers.size > 1)) {
    throw new Error("Guests in a group must sit together before the plan can be published.");
  }
  plan.status = "PUBLISHED";
  writeMock(state);
  return plan;
}

export async function getGuestPortal(token: string): Promise<GuestPortal> {
  validateSecret(token);
  if (remote) {
    const query = `query GetGuestPortal($token: String!) { getGuestPortal(token: $token) { eventName eventDate guestName rsvpStatus tableNumber seatingPublished } }`;
    return graph<GuestPortal>(query, { token });
  }
  const tokenHash = await hashSecret(token);
  const guest = readMock().guests.find((item) => item.inviteTokenHash === tokenHash);
  if (!guest) throw new Error("This private RSVP link is invalid or has been replaced.");
  const state = readMock();
  const event = state.events.find((item) => item.id === guest.eventId);
  if (!event) throw new Error("This event is no longer available.");
  const plan = state.plans.find((item) => item.eventId === guest.eventId);
  const published = plan?.status === "PUBLISHED";
  const tableNumber = published ? plan.tables.find((table) => table.guests.some((item) => item.id === guest.id))?.number ?? null : null;
  return {
    eventName: event.name,
    eventDate: event.date,
    guestName: guest.name,
    rsvpStatus: guest.rsvpStatus,
    tableNumber,
    seatingPublished: Boolean(published),
  };
}

export async function submitGuestRsvp(token: string, status: RsvpStatus): Promise<GuestPortal> {
  validateSecret(token);
  if (remote) {
    const mutation = `mutation SubmitGuestRsvp($token: String!, $status: String!) { submitGuestRsvp(token: $token, status: $status) { eventName eventDate guestName rsvpStatus tableNumber seatingPublished } }`;
    return graph<GuestPortal>(mutation, { token, status });
  }
  if (status !== "ATTENDING" && status !== "DECLINED") throw new Error("Choose accept or decline to respond.");
  const state = readMock();
  const tokenHash = await hashSecret(token);
  const guest = state.guests.find((item) => item.inviteTokenHash === tokenHash);
  if (!guest) throw new Error("This private RSVP link is invalid or has been replaced.");
  guest.rsvpStatus = status;
  invalidateMockPlan(state, guest.eventId);
  writeMock(state);
  return getGuestPortal(token);
}

export function watchEvent(eventId: string, hostToken: string, onChange: () => void): () => void {
  if (!remote && !localDemoMode) {
    throw new Error("The AWS backend is not configured. Add the AppSync URL and API key in the hosting environment.");
  }
  if (!remote) {
    window.addEventListener(changedEvent, onChange);
    return () => window.removeEventListener(changedEvent, onChange);
  }
  void eventId;
  void hostToken;
  const refreshWhenVisible = () => {
    if (document.visibilityState === "visible") onChange();
  };
  const timer = window.setInterval(refreshWhenVisible, 15_000);
  document.addEventListener("visibilitychange", refreshWhenVisible);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", refreshWhenVisible);
  };
}

export const isAwsConnected = remote;
export const getActiveEventId = (): string | null => localStorage.getItem(activeEventKey);
export const setActiveEventId = (id: string, hostToken: string): void => {
  localStorage.setItem(activeEventKey, id);
  localStorage.setItem(`seatsync-host:${id}`, hostToken);
};
export const getStoredHostToken = (id: string): string | null => localStorage.getItem(`seatsync-host:${id}`);
export const getStoredInvite = (eventId: string, guestId: string): string | null => localStorage.getItem(`seatsync-invite:${eventId}:${guestId}`);
export const saveInvite = (eventId: string, guestId: string, token: string): void => localStorage.setItem(`seatsync-invite:${eventId}:${guestId}`, token);
export const getHostUrl = (eventId: string, hostToken: string): string => `${window.location.origin}${window.location.pathname}?event=${encodeURIComponent(eventId)}#host=${encodeURIComponent(hostToken)}`;
export const getGuestUrl = (eventId: string, token: string): string => `${window.location.origin}${window.location.pathname}?event=${encodeURIComponent(eventId)}#guest=${encodeURIComponent(token)}`;
