import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Copy,
  Crown,
  Download,
  LayoutDashboard,
  Link2,
  LoaderCircle,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Users,
  Utensils,
  WandSparkles,
  X,
} from "lucide-react";
import {
  addGuest,
  createEvent,
  generatePlan,
  getActiveEventId,
  getEvent,
  getGuests,
  getPlan,
  getRsvpUrl,
  isAwsConnected,
  publishPlan,
  removeGuest,
  RsvpStatus,
  SeatingEvent,
  SeatingPlan,
  setActiveEventId,
  updateGuest,
  watchEvent,
  Guest,
} from "./api";

type View = "overview" | "guests" | "seating";

const sampleGuests = [
  { name: "Arjun Mehta", groupName: "Mehta family" },
  { name: "Kavya Mehta", groupName: "Mehta family" },
  { name: "Rohan Mehta", groupName: "Mehta family" },
  { name: "Priya Nair", groupName: "College friends" },
  { name: "Dev Shah", groupName: "College friends" },
  { name: "Ananya Rao", groupName: "College friends" },
  { name: "Mira Kapoor", groupName: "Work friends" },
  { name: "Ishaan Kapoor", groupName: "Work friends" },
  { name: "Leela Iyer", groupName: "Family friends" },
  { name: "Kabir Iyer", groupName: "Family friends" },
  { name: "Nisha Verma", groupName: "Family friends" },
  { name: "Aarav Verma", groupName: "Family friends" },
];

function initials(name: string): string {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase();
}

function displayDate(date: string): string {
  if (!date) return "Date to be announced";
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function App() {
  const [event, setEvent] = useState<SeatingEvent | null>(null);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [plan, setPlan] = useState<SeatingPlan | null>(null);
  const [view, setView] = useState<View>("overview");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [eventId, setEventId] = useState(
    new URLSearchParams(window.location.search).get("event") ?? getActiveEventId(),
  );
  const [guestName, setGuestName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [avoidGuestIds, setAvoidGuestIds] = useState<string[]>([]);
  const [eventName, setEventName] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [tableCount, setTableCount] = useState(10);
  const [tableCapacity, setTableCapacity] = useState(8);
  const [copied, setCopied] = useState(false);

  const guestMode = new URLSearchParams(window.location.search).has("event");
  const attending = guests.filter((guest) => guest.rsvpStatus === "ATTENDING").length;
  const declined = guests.filter((guest) => guest.rsvpStatus === "DECLINED").length;
  const pending = guests.length - attending - declined;
  const capacity = (event?.tableCount ?? 0) * (event?.tableCapacity ?? 0);

  const refresh = useCallback(async () => {
    if (!eventId) {
      setLoading(false);
      return;
    }
    try {
      const [nextEvent, nextGuests, nextPlan] = await Promise.all([
        getEvent(eventId),
        getGuests(eventId),
        getPlan(eventId),
      ]);
      if (!nextEvent) {
        setError("This event link is invalid or the event is no longer available.");
        setEvent(null);
        setGuests([]);
        setPlan(null);
      } else {
        setEvent(nextEvent);
        setGuests(nextGuests);
        setPlan(nextPlan);
        setError("");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load your event.");
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!eventId) return;
    return watchEvent(eventId, () => void refresh());
  }, [eventId, refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function handleCreateEvent(eventForm: React.FormEvent) {
    eventForm.preventDefault();
    if (tableCount * tableCapacity > 600) {
      setError("An event can have up to 600 seats. Adjust the table count or seats per table.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const created = await createEvent({
        name: eventName.trim(),
        date: eventDate,
        tableCount,
        tableCapacity,
      });
      setActiveEventId(created.id);
      setEventId(created.id);
      window.history.replaceState({}, "", window.location.pathname);
      setNotice("Your event space is ready.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the event.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddGuest(eventForm: React.FormEvent) {
    eventForm.preventDefault();
    if (!event || !guestName.trim()) return;
    setBusy(true);
    setError("");
    try {
      await addGuest(event.id, {
        name: guestName.trim(),
        groupName: groupName.trim(),
        avoidGuestIds,
      });
      setGuestName("");
      setGroupName("");
      setAvoidGuestIds([]);
      setNotice("Guest added.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add guest.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSampleEvent() {
    setBusy(true);
    setError("");
    try {
      const created = await createEvent({
        name: "Aarav & Meera's Wedding",
        date: "2026-12-27",
        tableCount: 4,
        tableCapacity: 4,
      });
      for (const guest of sampleGuests) await addGuest(created.id, { ...guest, avoidGuestIds: [] });
      setActiveEventId(created.id);
      setEventId(created.id);
      setNotice("Sample wedding loaded. Add constraints or generate a seating plan.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the sample event.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerate() {
    if (!event) return;
    setBusy(true);
    setError("");
    try {
      await generatePlan(event.id);
      setView("seating");
      setNotice("A draft seating plan is ready to review.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not generate the seating plan.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    if (!event) return;
    setBusy(true);
    setError("");
    try {
      await publishPlan(event.id);
      setNotice("Your seating plan is now published.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not publish the plan.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRsvp(guest: Guest, status: RsvpStatus) {
    setBusy(true);
    setError("");
    try {
      await updateGuest(guest.eventId, guest.id, { rsvpStatus: status });
      setNotice("Your RSVP has been updated.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update RSVP.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGuest(guest: Guest) {
    if (!window.confirm(`Remove ${guest.name} from the guest list?`)) return;
    setBusy(true);
    setError("");
    try {
      await removeGuest(guest.eventId, guest.id);
      setNotice(`${guest.name} removed.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove guest.");
    } finally {
      setBusy(false);
    }
  }

  async function copyRsvpLink() {
    if (!event) return;
    try {
      await navigator.clipboard.writeText(getRsvpUrl(event.id));
      setCopied(true);
      setNotice("RSVP link copied. Share it with your guests.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy the link. Copy it from your browser address bar instead.");
    }
  }

  function downloadPlan() {
    if (!event || !plan) return;
    const rows = [["Table", "Guest", "RSVP"]];
    for (const table of plan.tables) {
      for (const guest of table.guests) rows.push([`Table ${table.number}`, guest.name, guest.rsvpStatus]);
    }
    const csv = rows.map((row) => row.map((field) => `"${field.replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${event.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-seating.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const rsvpOptions: RsvpStatus[] = ["ATTENDING", "DECLINED"];
  const groups = useMemo(() => [...new Set(guests.map((guest) => guest.groupName).filter(Boolean))], [guests]);

  if (loading) {
    return <div className="loading-screen"><LoaderCircle className="spin" size={28} /><span>Setting the table...</span></div>;
  }

  if (guestMode && event) {
    return (
      <div className="guest-page">
        <header className="guest-topbar"><Brand /><span className="guest-tag">Guest RSVP</span></header>
        <main className="guest-content">
          <div className="eyebrow"><span className="eyebrow-dot" /> YOU'RE INVITED</div>
          <h1>{event.name}</h1>
          <p className="guest-date">{displayDate(event.date)}</p>
          <section className="rsvp-card" id="rsvp">
            <div className="rsvp-heading"><div><span className="section-kicker">KINDLY RESPOND</span><h2>Will you be joining us?</h2></div><div className="rsvp-icon"><Send size={19} /></div></div>
            <p>Find your name below and let the hosts know. You can update your response anytime.</p>
            <div className="guest-rsvp-list">
              {guests.length === 0 && <div className="empty-row">The hosts are still adding guests. Check back soon.</div>}
              {guests.map((guest) => (
                <div className="rsvp-guest-row" key={guest.id}>
                  <Avatar name={guest.name} />
                  <div className="rsvp-guest-name"><strong>{guest.name}</strong><small>{guest.groupName || "Guest"}</small></div>
                  <div className="rsvp-actions">
                    {rsvpOptions.map((status) => (
                      <button
                        key={status}
                        className={`rsvp-option ${guest.rsvpStatus === status ? "selected" : ""}`}
                        disabled={busy}
                        onClick={() => void handleRsvp(guest, status)}
                      >
                        {status === "ATTENDING" ? "Joyfully accept" : "Regretfully decline"}
                      </button>
                    ))}
                    {guest.rsvpStatus === "PENDING" && <span className="status-pill pending">Awaiting response</span>}
                  </div>
                </div>
              ))}
            </div>
            <p className="privacy-note"><CircleHelp size={15} /> Only share this RSVP link with invited guests.</p>
          </section>
          <p className="guest-footer">Thoughtfully planned with <strong>SeatSync</strong></p>
        </main>
        <Toast error={error} notice={notice} onDismiss={() => { setError(""); setNotice(""); }} />
      </div>
    );
  }

  if (!event) {
    return (
      <div className="welcome-page">
        <header className="welcome-header"><Brand /><span className="welcome-label">WEDDING SEATING, MADE SIMPLE</span></header>
        <main className="welcome-layout">
          <div className="welcome-copy">
            <div className="eyebrow"><span className="eyebrow-dot" /> A CALMER WAY TO PLAN YOUR DAY</div>
            <h1>A seat for<br /><em>everyone.</em></h1>
            <p>Bring your guest list, table plan, and all those little seating requests together in one thoughtful space.</p>
            <div className="welcome-points"><span><Check size={16} /> Guest RSVPs in one place</span><span><Check size={16} /> Seating that respects your wishes</span><span><Check size={16} /> A plan everyone can find</span></div>
            <div className="welcome-footnote"><Sparkles size={16} /> Made for the moments that matter.</div>
          </div>
          <div className="create-card">
            <div className="card-overline">YOUR CELEBRATION STARTS HERE</div>
            <h2>Create your wedding</h2>
            <p>Set up your event details. You can change them later.</p>
            <form onSubmit={(eventForm) => void handleCreateEvent(eventForm)} className="event-form">
              <label>Couple's names<input autoFocus required maxLength={100} placeholder="e.g. Aarav & Meera" value={eventName} onChange={(input) => setEventName(input.target.value)} /></label>
              <label>Wedding date<input type="date" value={eventDate} onChange={(input) => setEventDate(input.target.value)} /></label>
              <div className="form-grid">
                <label>Number of tables<input type="number" min={1} max={60} required value={tableCount} onChange={(input) => setTableCount(Number(input.target.value))} /></label>
                <label>Seats per table<input type="number" min={1} max={20} required value={tableCapacity} onChange={(input) => setTableCapacity(Number(input.target.value))} /></label>
              </div>
              <div className="capacity-preview"><Utensils size={16} /><span>Space for <strong>{tableCount * tableCapacity} guests</strong></span></div>
              <button className="primary-button full-button" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={17} />} Create your event <ArrowRight size={17} /></button>
            </form>
            <button className="sample-link" disabled={busy} onClick={() => void handleSampleEvent()}>Explore with sample wedding data <ArrowDownRight size={15} /></button>
            <div className="secure-note"><CheckCircle2 size={14} /> Anyone with the event link can access this demo event.</div>
          </div>
        </main>
        <footer className="welcome-footer"><span>SEATSYNC</span><span>Make room for what matters.</span><span>Built for your big day <span className="footer-heart">♥</span></span></footer>
        <Toast error={error} notice={notice} onDismiss={() => { setError(""); setNotice(""); }} />
      </div>
    );
  }

  const occupiedSeats = plan?.tables.reduce((sum, table) => sum + table.guests.length, 0) ?? 0;
  const unseated = guests.filter((guest) => guest.rsvpStatus !== "DECLINED" && !plan?.tables.some((table) => table.guests.some((seated) => seated.id === guest.id)));
  const tableAssignments = new Map<string, number>();
  plan?.tables.forEach((table) => table.guests.forEach((guest) => tableAssignments.set(guest.id, table.number)));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <div className="sidebar-event">
          <div className="event-monogram">{initials(event.name)}</div>
          <div className="sidebar-event-copy"><strong>{event.name}</strong><small>{displayDate(event.date)}</small></div>
          <ChevronDown size={16} />
        </div>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="main-nav">
          <NavButton active={view === "overview"} icon={<LayoutDashboard size={18} />} label="Overview" onClick={() => setView("overview")} />
          <NavButton active={view === "guests"} icon={<Users size={18} />} label="Guest list" count={guests.length} onClick={() => setView("guests")} />
          <NavButton active={view === "seating"} icon={<Utensils size={18} />} label="Seating plan" onClick={() => setView("seating")} />
        </nav>
        <div className="sidebar-bottom">
          <div className={`connection-indicator ${isAwsConnected ? "connected" : "demo"}`}><span />{isAwsConnected ? "Connected to AWS" : "Demo workspace"}</div>
          <div className="help-card"><div className="help-icon"><CircleHelp size={17} /></div><strong>Need a hand?</strong><span>Your seating plan is saved as you go.</span></div>
          <div className="profile-row"><div className="host-avatar"><Crown size={15} /></div><div><strong>Event host</strong><small>Wedding planner</small></div><ChevronDown size={15} /></div>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-slash">/</span><strong>{view === "overview" ? "Overview" : view === "guests" ? "Guest list" : "Seating plan"}</strong></div>
          <div className="topbar-actions"><span className="saved-label"><span /> All changes saved</span><button className="outline-button" onClick={() => void copyRsvpLink()}><Link2 size={16} /> <span>{copied ? "Copied!" : "Share RSVP link"}</span><Copy className="copy-icon" size={14} /></button></div>
        </header>

        <div className="content">
          {view === "overview" && (
            <>
              <section className="page-heading">
                <div><div className="eyebrow"><span className="eyebrow-dot" /> EVENT OVERVIEW</div><h1>{event.name}</h1><p className="subheading"><span>{displayDate(event.date)}</span><span className="subheading-dot">·</span><span>{event.tableCount} tables, {event.tableCapacity} seats each</span></p></div>
                <button className="primary-button" onClick={() => void handleGenerate()} disabled={busy || guests.length === 0}>{busy ? <LoaderCircle className="spin" size={17} /> : <WandSparkles size={17} />} Generate seating <ArrowRight size={17} /></button>
              </section>
              <section className="metric-grid">
                <MetricCard label="INVITED GUESTS" value={guests.length} detail={`Capacity for ${capacity}`} icon={<Users size={18} />} accent="sage" />
                <MetricCard label="JOYFULLY ACCEPTED" value={attending} detail={guests.length ? `${Math.round(attending / guests.length * 100)}% of your guest list` : "Waiting for your first RSVP"} icon={<CheckCircle2 size={18} />} accent="green" />
                <MetricCard label="AWAITING RESPONSE" value={pending} detail={declined ? `${declined} unable to attend` : "Share the RSVP link"} icon={<Send size={18} />} accent="amber" />
                <MetricCard label="SEATS PLANNED" value={occupiedSeats} detail={plan ? `${plan.status === "PUBLISHED" ? "Published" : "Draft"} · ${plan.tables.length} tables` : "Not arranged yet"} icon={<Utensils size={18} />} accent="lavender" />
              </section>

              <div className="overview-grid">
                <section className="panel guest-summary">
                  <div className="panel-heading"><div><span className="section-kicker">YOUR PEOPLE</span><h2>Guest list <span className="heading-count">{guests.length}</span></h2></div><button className="text-button" onClick={() => setView("guests")}>Manage guests <ArrowRight size={15} /></button></div>
                  {guests.length === 0 ? <EmptyState icon={<Users size={22} />} title="Your guest list starts here" text="Add your guests, then invite them to RSVP." action="Add guests" onAction={() => setView("guests")} /> : (
                    <div className="summary-list">
                      {guests.slice(0, 6).map((guest) => <GuestRow key={guest.id} guest={guest} table={tableAssignments.get(guest.id)} />)}
                      {guests.length > 6 && <button className="show-more" onClick={() => setView("guests")}>View all {guests.length} guests <ArrowRight size={14} /></button>}
                    </div>
                  )}
                </section>
                <section className="panel seating-summary">
                  <div className="panel-heading"><div><span className="section-kicker">THE TABLE PLAN</span><h2>Seating at a glance</h2></div><button className="icon-button" aria-label="View seating plan" onClick={() => setView("seating")}><ArrowRight size={17} /></button></div>
                  {plan ? <MiniPlan plan={plan} capacity={event.tableCapacity} /> : <EmptyState icon={<Utensils size={22} />} title="The tables are waiting" text="Generate a draft and let SeatSync find a thoughtful arrangement." action="Create seating plan" onAction={() => void handleGenerate()} />}
                </section>
              </div>
              <section className="tip-banner"><div className="tip-spark"><Sparkles size={18} /></div><div><strong>A little planning goes a long way</strong><p>Group guests who know each other, and flag anyone who should sit at separate tables. SeatSync will take it from there.</p></div><button className="tip-link" onClick={() => setView("guests")}>Set preferences <ArrowRight size={15} /></button></section>
            </>
          )}

          {view === "guests" && (
            <>
              <section className="page-heading">
                <div><div className="eyebrow"><span className="eyebrow-dot" /> THE PEOPLE WHO MAKE YOUR DAY</div><h1>Your guest list</h1><p className="subheading">Add guests, organize groups, and keep track of RSVPs.</p></div>
                <button className="outline-button large" onClick={() => void copyRsvpLink()}><Link2 size={16} /> Share RSVP link <Copy size={14} /></button>
              </section>
              <div className="guest-workspace">
                <section className="panel add-guest-panel">
                  <div className="panel-heading"><div><span className="section-kicker">GROW YOUR LIST</span><h2>Add a guest</h2></div><div className="panel-icon"><Plus size={18} /></div></div>
                  <p className="panel-intro">Guests in the same group will be seated together. Set a group name to keep family or friends at the same table.</p>
                  <form onSubmit={(form) => void handleAddGuest(form)} className="add-guest-form">
                    <label>Guest name<input required maxLength={100} placeholder="e.g. Riya Sharma" value={guestName} onChange={(input) => setGuestName(input.target.value)} /></label>
                    <label>Group <span className="optional-label">OPTIONAL</span><input list="guest-groups" maxLength={60} placeholder="e.g. Sharma family" value={groupName} onChange={(input) => setGroupName(input.target.value)} /><datalist id="guest-groups">{groups.map((group) => <option key={group} value={group} />)}</datalist></label>
                    <label>Keep apart from <span className="optional-label">OPTIONAL</span><select multiple value={avoidGuestIds} onChange={(input) => setAvoidGuestIds(Array.from(input.target.selectedOptions, (option) => option.value))}><option disabled value="">Choose guests</option>{guests.map((guest) => <option key={guest.id} value={guest.id}>{guest.name}</option>)}</select><small className="field-hint">Hold Ctrl (or Command) to select more than one.</small></label>
                    <button className="primary-button full-button" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />} Add to guest list</button>
                  </form>
                  <div className="capacity-note"><Utensils size={15} /><span><strong>{Math.max(capacity - guests.length, 0)} seats open</strong> of {capacity} total seats</span></div>
                </section>
                <section className="panel guest-table-panel">
                  <div className="panel-heading"><div><span className="section-kicker">EVERYONE INVITED</span><h2>Guests <span className="heading-count">{guests.length}</span></h2></div><div className="rsvp-legend"><span><i className="legend-dot attending" />Accepted {attending}</span><span><i className="legend-dot pending" />Pending {pending}</span></div></div>
                  {guests.length === 0 ? <EmptyState icon={<Users size={22} />} title="No guests yet" text="Add someone to get your list started." /> : (
                    <div className="guest-table-wrap"><table className="guest-table"><thead><tr><th>GUEST</th><th>GROUP</th><th>RSVP</th><th>SEAT</th><th aria-label="Actions" /></tr></thead><tbody>
                      {guests.map((guest) => (
                        <tr key={guest.id}>
                          <td><div className="guest-cell"><Avatar name={guest.name} /><strong>{guest.name}</strong></div></td>
                          <td>{guest.groupName ? <span className="group-chip">{guest.groupName}</span> : <span className="muted-cell">No group</span>}</td>
                          <td><select className={`status-select ${guest.rsvpStatus.toLowerCase()}`} value={guest.rsvpStatus} onChange={(input) => void updateGuest(guest.eventId, guest.id, { rsvpStatus: input.target.value as RsvpStatus }).then(refresh).catch((caught: Error) => setError(caught.message))}><option value="PENDING">Awaiting RSVP</option><option value="ATTENDING">Accepted</option><option value="DECLINED">Declined</option></select></td>
                          <td>{tableAssignments.has(guest.id) ? <span className="seat-chip">Table {tableAssignments.get(guest.id)}</span> : <span className="muted-cell">—</span>}</td>
                          <td><button className="delete-guest" title={`Remove ${guest.name}`} aria-label={`Remove ${guest.name}`} onClick={() => void handleDeleteGuest(guest)}><Trash2 size={15} /></button></td>
                        </tr>
                      ))}
                    </tbody></table></div>
                  )}
                  {guests.length > 0 && <div className="guest-table-foot"><span>{guests.length} invited · {capacity} seats available</span><button className="text-button" onClick={() => void copyRsvpLink()}><Link2 size={14} /> Copy guest RSVP link</button></div>}
                </section>
              </div>
            </>
          )}

          {view === "seating" && (
            <>
              <section className="page-heading">
                <div><div className="eyebrow"><span className="eyebrow-dot" /> EVERYONE, RIGHT WHERE THEY BELONG</div><h1>Seating plan</h1><p className="subheading">A thoughtful arrangement, with room for every guest.</p></div>
                <div className="heading-actions">{plan && <button className="outline-button" onClick={downloadPlan}><Download size={16} /> Export CSV</button>}<button className="primary-button" disabled={busy || guests.length === 0} onClick={() => void handleGenerate()}>{busy ? <LoaderCircle className="spin" size={17} /> : <WandSparkles size={17} />} {plan ? "Regenerate plan" : "Generate plan"} <ArrowRight size={17} /></button></div>
              </section>
              {!plan ? (
                <section className="panel no-plan-panel"><div className="large-plan-icon"><WandSparkles size={26} /></div><span className="section-kicker">A LITTLE SEATING MAGIC</span><h2>Let's find everyone their place.</h2><p>SeatSync keeps groups together, honors your keep-apart requests, and makes sure every table stays within capacity.</p><button className="primary-button" disabled={busy || guests.length === 0} onClick={() => void handleGenerate()}>{busy ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={17} />} Generate my seating plan <ArrowRight size={17} /></button>{guests.length === 0 && <span className="plan-hint">Add guests before creating a seating plan.</span>}</section>
              ) : (
                <>
                  <div className={`plan-status-banner ${plan.status === "PUBLISHED" ? "published" : "draft"}`}><div className="status-banner-icon">{plan.status === "PUBLISHED" ? <CheckCircle2 size={19} /> : <Sparkles size={18} />}</div><div><strong>{plan.status === "PUBLISHED" ? "Your plan is published" : "Your draft is ready to review"}</strong><span>{occupiedSeats} guests seated · {unseated.length} still need a seat</span></div>{plan.status !== "PUBLISHED" && <button className="publish-button" disabled={busy || unseated.length > 0} onClick={() => void handlePublish()}><Check size={16} /> Publish plan</button>}{plan.status === "PUBLISHED" && <span className="published-pill"><Check size={13} /> LIVE</span>}</div>
                  {unseated.length > 0 && <div className="warning-banner"><CircleHelp size={17} /><span><strong>{unseated.length} guest{unseated.length === 1 ? "" : "s"} need a seat.</strong> Add table capacity or adjust groups and try generating again.</span></div>}
                  <div className="table-grid">{plan.tables.map((table) => <TableCard key={table.number} table={table} capacity={event.tableCapacity} />)}</div>
                  <section className="panel plan-legend"><div className="legend-item"><span className="legend-avatar sample-a">A</span><span>Guests in the same group stay together</span></div><div className="legend-item"><span className="legend-lock"><Check size={13} /></span><span>Keep-apart preferences are respected</span></div><div className="legend-item"><span className="legend-seats"><Utensils size={14} /></span><span>Table capacity: {event.tableCapacity}</span></div></section>
                </>
              )}
            </>
          )}
        </div>
        <footer className="app-footer"><span>Made for your big day <span className="footer-heart">♥</span></span><span>SeatSync <i>·</i> Make room for what matters.</span></footer>
      </main>
      <Toast error={error} notice={notice} onDismiss={() => { setError(""); setNotice(""); }} />
    </div>
  );
}

function Brand() {
  return <a className="brand" href="/" aria-label="SeatSync home"><span className="brand-mark"><span /><span /><span /><span /></span><span className="brand-word">seat<span>sync</span><i>.</i></span></a>;
}

function Avatar({ name }: { name: string }) {
  return <span className={`avatar avatar-${(name.charCodeAt(0) || 0) % 5}`}>{initials(name)}</span>;
}

function NavButton({ active, icon, label, count, onClick }: { active: boolean; icon: React.ReactNode; label: string; count?: number; onClick: () => void }) {
  return <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}>{icon}<span>{label}</span>{count !== undefined && <small>{count}</small>}</button>;
}

function MetricCard({ label, value, detail, icon, accent }: { label: string; value: number; detail: string; icon: React.ReactNode; accent: string }) {
  return <article className="metric-card"><div className={`metric-icon ${accent}`}>{icon}</div><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong><span className="metric-detail">{detail}</span></article>;
}

function GuestRow({ guest, table }: { guest: Guest; table?: number }) {
  return <div className="summary-guest"><Avatar name={guest.name} /><div className="summary-guest-copy"><strong>{guest.name}</strong><small>{guest.groupName || "No group assigned"}</small></div><span className={`status-pill ${guest.rsvpStatus.toLowerCase()}`}>{guest.rsvpStatus === "ATTENDING" ? "Accepted" : guest.rsvpStatus === "DECLINED" ? "Declined" : "Pending"}</span>{table && <span className="seat-chip">T{table}</span>}</div>;
}

function EmptyState({ icon, title, text, action, onAction }: { icon: React.ReactNode; title: string; text: string; action?: string; onAction?: () => void }) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><strong>{title}</strong><p>{text}</p>{action && onAction && <button className="text-button" onClick={onAction}>{action} <ArrowRight size={14} /></button>}</div>;
}

function MiniPlan({ plan, capacity }: { plan: SeatingPlan; capacity: number }) {
  const tables = plan.tables.filter((table) => table.guests.length > 0).slice(0, 5);
  return <div className="mini-plan"><div className="mini-plan-meta"><span className={`status-pill ${plan.status.toLowerCase()}`}>{plan.status === "PUBLISHED" ? "Published" : "Draft plan"}</span><span>{plan.tables.reduce((count, table) => count + table.guests.length, 0)} guests seated</span></div><div className="mini-table-list">{tables.map((table) => <div className="mini-table" key={table.number}><div className="table-number">{String(table.number).padStart(2, "0")}</div><div className="mini-table-info"><strong>Table {table.number}</strong><div className="mini-avatars">{table.guests.slice(0, 4).map((guest) => <Avatar key={guest.id} name={guest.name} />)}{table.guests.length > 4 && <span className="more-guests">+{table.guests.length - 4}</span>}</div></div><span className="table-capacity">{table.guests.length}/{capacity}</span></div>)}</div>{!tables.length && <span className="mini-empty">No guests are seated yet.</span>}</div>;
}

function TableCard({ table, capacity }: { table: SeatingPlan["tables"][number]; capacity: number }) {
  return <article className="table-card"><header className="table-card-header"><div className="table-roundel"><Utensils size={16} /></div><div><span className="section-kicker">YOUR TABLE</span><h3>Table {String(table.number).padStart(2, "0")}</h3></div><span className="table-capacity">{table.guests.length} <i>/ {capacity}</i></span></header><div className="table-visual"><span className="table-center" /><span className="seat-dot seat-top-left" /><span className="seat-dot seat-top-right" /><span className="seat-dot seat-right" /><span className="seat-dot seat-bottom-right" /><span className="seat-dot seat-bottom-left" /><span className="seat-dot seat-left" /></div><div className="table-guest-list">{table.guests.length ? table.guests.map((guest) => <div className="table-guest" key={guest.id}><Avatar name={guest.name} /><span>{guest.name}</span>{guest.groupName && <small>{guest.groupName}</small>}</div>) : <div className="empty-table">This table is waiting for guests.</div>}</div><footer className="table-card-footer"><span><Users size={14} /> {table.guests.length} guest{table.guests.length === 1 ? "" : "s"}</span>{table.guests.length === capacity && <span className="table-full"><CheckCircle2 size={14} /> Full</span>}</footer></article>;
}

function Toast({ error, notice, onDismiss }: { error: string; notice: string; onDismiss: () => void }) {
  const message = error || notice;
  if (!message) return null;
  return <div className={`toast ${error ? "error" : "success"}`} role={error ? "alert" : "status"}><span className="toast-icon">{error ? <CircleHelp size={18} /> : <CheckCircle2 size={18} />}</span><span>{message}</span><button aria-label="Dismiss message" onClick={onDismiss}><X size={16} /></button></div>;
}

export default App;
