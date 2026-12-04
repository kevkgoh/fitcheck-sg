import { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowDown, ArrowUpRight, Clock3, CloudSun, Dumbbell, ExternalLink, Moon, Sun } from 'lucide-react';
import { pm25Band, psiBand, regions, type HazeSnapshot, type Region } from '../shared/haze';
import { gymRefreshErrorMessage } from '../shared/gyms';
import type { GymSnapshot } from '../shared/gyms';

const isStale = (timestamp: string, maxAgeMs: number) => {
  const time = Date.parse(timestamp);
  return !Number.isFinite(time) || Date.now() - time > maxAgeMs || time > Date.now() + 5 * 60_000;
};
const regionNames: Record<Region, string> = { north: 'North', south: 'South', east: 'East', west: 'West', central: 'Central' };
const apiBase = import.meta.env.VITE_API_URL || '';

function formatTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Time unavailable';
  return new Intl.DateTimeFormat('en-SG', { timeZone: 'Asia/Singapore', hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }).format(date);
}

function regionalMaximum(snapshot: HazeSnapshot | null, field: 'psi' | 'pm25Hourly') {
  if (!snapshot) return null;
  const available = regions.flatMap((region) => {
    const value = snapshot.regions[region][field];
    return value === null ? [] : [{ region, value }];
  });
  return available.reduce<{ region: Region; value: number } | null>((highest, current) => !highest || current.value > highest.value ? current : highest, null);
}

function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return window.localStorage.getItem('fitcheck-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [snapshot, setSnapshot] = useState<HazeSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState('');
  const [gymSnapshot, setGymSnapshot] = useState<GymSnapshot | null>(null);
  const [gymError, setGymError] = useState('');
  const [gymLoading, setGymLoading] = useState(true);
  const [gymFilter, setGymFilter] = useState('all');
  const [gymSearch, setGymSearch] = useState('');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem('fitcheck-theme', theme); } catch { /* Theme still applies for this session. */ }
  }, [theme]);

  const load = useCallback(async () => {
    setError('');
    try {
      const response = await fetch(`${apiBase}/api/haze/current`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load air-quality data.');
      setSnapshot(body);
      setUpdatedAt(new Date().toISOString());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load air-quality data.');
    } finally { setLoading(false); }
  }, []);

  const loadGyms = useCallback(async () => {
    setGymError('');
    try {
      const response = await fetch(`${apiBase}/api/gyms`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load ActiveSG gym capacity.');
      setGymSnapshot(body);
    } catch (e) {
      setGymError(e instanceof Error ? e.message : 'Unable to load ActiveSG gym capacity.');
    } finally { setGymLoading(false); }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    void loadGyms();
    const timer = window.setInterval(() => void loadGyms(), 10 * 60_000);
    return () => window.clearInterval(timer);
  }, [loadGyms]);

  const maxPsi = snapshot ? Math.max(50, ...regions.map((region) => snapshot.regions[region].psi ?? 0)) : 100;
  const highestPsi = regionalMaximum(snapshot, 'psi');
  const highestPm25 = regionalMaximum(snapshot, 'pm25Hourly');
  const representative = psiBand(highestPsi?.value ?? null);
  const stalePsi = snapshot ? isStale(snapshot.timestamp, 45 * 60_000) : false;
  const stalePm = snapshot ? isStale(snapshot.pm25Timestamp, 2.5 * 60 * 60_000) : false;
  const visibleGyms = (gymSnapshot?.gyms ?? []).filter((gym) => {
    if (!gym.name.toLowerCase().includes(gymSearch.trim().toLowerCase())) return false;
    if (gymFilter === 'all') return true;
    if (gymFilter === 'open') return !gym.isClosed;
    if (gymFilter === 'closed') return gym.isClosed;
    const tone = gym.capacityPercentage === 0 ? 'unknown' : gym.capacityPercentage <= 30 ? 'low' : gym.capacityPercentage <= 70 ? 'moderate' : 'busy';
    return tone === gymFilter;
  });

  return <main className="shell">
    <header className="topbar">
      <a className="brand" href="#top"><span className="brand-icon"><Activity size={18} strokeWidth={2.6} /></span>fitcheck<span className="brand-sg">SG</span></a>
      <div className="nav-actions"><div className="top-meta"><span className="live-dot" /> Singapore <span className="meta-divider">/</span> <span>Air quality</span></div><button type="button" className="theme-toggle" onClick={() => setTheme((current) => current === 'light' ? 'dark' : 'light')} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`} aria-pressed={theme === 'dark'} title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}</button></div>
    </header>

    <section className="intro" id="top">
      <div className="eyebrow"><span className="eyebrow-line" /> YOUR OUTDOOR CHECK-IN</div>
      <h1>Step out<br /><span>in the know.</span></h1>
      <p className="intro-copy">A clear read on Singapore’s air, before you head out.</p>
      <div className="conditions"><CloudSun size={17} /><span>Singapore-wide conditions</span><span className="dot-separator">·</span><span>{snapshot ? `Updated ${formatTime(snapshot.updatedAt)} SGT` : 'Fetching latest readings'}</span></div>
    </section>

    {error && <section className="error-banner"><strong>Couldn’t load live readings.</strong> {error} <button onClick={() => { setLoading(true); void load(); }}>Try again</button></section>}

    <section className="summary-grid" aria-label="Current air quality summary">
      <article className="summary-card psi-card">
        <div className="card-top"><span className="metric-label">HIGHEST 24-HOUR PSI</span><span className={`status-pill ${representative.tone}`}><span className="pill-dot" />{snapshot ? representative.label : 'Loading'}</span></div>
        <div className="metric-value">{loading && !snapshot ? <span className="skeleton number-skeleton" /> : highestPsi?.value ?? '—'}<span className="metric-unit">PSI</span></div>
        <div className="metric-foot"><span>{highestPsi ? `Highest in ${regionNames[highestPsi.region]}` : 'Highest regional reading'}</span><span className="metric-icon"><Activity size={17} /></span></div>
      </article>
      <article className="summary-card pm-card">
        <div className="card-top"><span className="metric-label">HIGHEST 1-HOUR PM2.5</span><span className={`status-pill ${pm25Band(highestPm25?.value ?? null).tone}`}><span className="pill-dot" />{snapshot ? pm25Band(highestPm25?.value ?? null).label : 'Loading'}</span></div>
        <div className="metric-value">{loading && !snapshot ? <span className="skeleton number-skeleton" /> : highestPm25?.value ?? '—'}<span className="metric-unit">µg/m³</span></div>
        <div className="metric-foot"><span>{highestPm25 ? `Highest in ${regionNames[highestPm25.region]}` : 'Highest regional reading'}</span><span className="metric-icon blue"><ArrowDown size={17} /></span></div>
      </article>
      <article className="summary-card status-card">
        <div className="card-top"><span className="metric-label">YOUR SNAPSHOT</span><span className="snapshot-icon"><Activity size={16} /></span></div>
        <div className="snapshot-title">{snapshot ? (stalePsi || stalePm ? 'Readings may be outdated' : 'All regions reporting') : loading ? 'Getting readings' : 'No live data'}</div>
        <p>{snapshot ? stalePsi || stalePm ? 'One or more readings are older than expected. PSI is flagged after 45 minutes; 1-hour PM2.5 after 2.5 hours. Check the timestamps below.' : 'Latest official readings are coming through.' : 'The official data source may be temporarily unavailable.'}</p>
        <div className="metric-foot"><span>Source: NEA via data.gov.sg</span><a className="snapshot-guidance" href="https://www.haze.gov.sg/" target="_blank" rel="noreferrer">Official haze updates <ArrowUpRight size={15} /></a></div>
      </article>
    </section>

    <section className="region-section">
      <div className="section-heading"><div><div className="eyebrow small"><span className="eyebrow-line" /> REGIONAL BREAKDOWN</div><h2>Across the island</h2><p>Compare the latest readings in each region. PSI and PM2.5 use separate scales.</p><p className="air-refresh-note">Official PSI and PM2.5 data updates every 15 minutes; FitCheck checks for new readings every 5 minutes.</p></div></div>
      <div className="region-list">
        <div className="region-columns" aria-hidden="true"><span>Region</span><span>24-hour PSI <small>Index</small></span><span>1-hour PM2.5 <small>µg/m³</small></span></div>
        {regions.map((region) => {
          const values = snapshot?.regions[region];
          const psiStatus = psiBand(values?.psi ?? null);
          const pmStatus = pm25Band(values?.pm25Hourly ?? null);
          return <article className="region-row" key={region}>
            <div className="region-name"><span className={`region-marker ${region}`} />{regionNames[region]}</div>
            <div className="psi-cell">
              <div className="bar-wrap"><div className="bar-track"><div className={`bar-fill ${psiStatus.tone}`} style={{ width: `${Math.min(100, ((values?.psi ?? 0) / maxPsi) * 100)}%` }} /></div><span className="bar-value">{loading && !snapshot ? '—' : values?.psi ?? '—'}</span></div>
              <div className={`region-status ${psiStatus.tone}`}><span className="pill-dot" />{values?.psi === null || !values ? 'Unavailable' : psiStatus.label}</div>
            </div>
            <div className={`region-pm ${pmStatus.tone}`}><span className="pm-status-dot" /><span>{loading && !snapshot ? '—' : values?.pm25Hourly ?? '—'}</span><em>{values?.pm25Hourly == null ? 'Unavailable' : pmStatus.label}</em></div>
          </article>;
        })}
      </div>
      <div className="air-quality-legend" aria-label="Reading category legends">
        <div className="legend-group"><strong>PSI categories</strong><span><i className="legend-swatch good" />Good to Moderate <small>0–100</small></span><span><i className="legend-swatch unhealthy" />Unhealthy <small>101–200</small></span><span><i className="legend-swatch very-unhealthy" />Very Unhealthy <small>201–300</small></span><span><i className="legend-swatch hazardous" />Hazardous <small>301+</small></span></div>
        <div className="legend-group pm-legend"><strong>1-hour PM2.5 (µg/m³)</strong><span><i className="legend-swatch good" />Normal <small>0–55</small></span><span><i className="legend-swatch moderate" />Elevated <small>56–150</small></span><span><i className="legend-swatch unhealthy" />High <small>151–250</small></span><span><i className="legend-swatch hazardous" />Very High <small>251+</small></span></div>
      </div>
      <div className="timestamps"><span><Clock3 size={14} /> 24-hour PSI: {snapshot ? formatTime(snapshot.updatedAt) : 'Waiting for data'} SGT{stalePsi && <b className="stale"> · May be stale</b>}</span><span>1-hour PM2.5: {snapshot ? formatTime(snapshot.pm25UpdatedAt) : 'Waiting for data'} SGT{stalePm && <b className="stale"> · May be stale</b>}</span><span className="page-refreshed">{updatedAt ? `Checked ${formatTime(updatedAt)}` : ''}</span></div>
    </section>

    <section className="gym-section" aria-label="ActiveSG gym capacity">
      <div className="section-heading gym-heading"><div><div className="eyebrow small"><span className="eyebrow-line" /> INDOOR OPTION</div><h2>Check the gym crowd</h2><p>Snapshots refresh every 15 minutes from 7:00 am to 10:00 pm SGT. Outside those hours, this section shows the latest saved snapshot.</p></div><div className="gym-source"><Dumbbell size={16} /> Latest ActiveSG capacity</div></div>
      {gymError && <div className="gym-error"><strong>Gym capacity unavailable.</strong> {gymError} <button onClick={() => { setGymLoading(true); void loadGyms(); }}>Try again</button></div>}
      {!gymError && gymSnapshot?.refreshStatus?.error && <div className="gym-notice">{gymRefreshErrorMessage(gymSnapshot.refreshStatus.error)} Last successful reading: {formatTime(gymSnapshot.updatedAt)} SGT.</div>}
      {!gymError && !gymSnapshot?.refreshStatus?.error && gymSnapshot?.stale && <div className="gym-notice">This reading may be stale. Check the official ActiveSG page before travelling.</div>}
      {!gymError && gymSnapshot && <div className="gym-filters">
        <label htmlFor="gym-name-search">Find a gym</label>
        <input id="gym-name-search" type="search" value={gymSearch} onChange={(event) => setGymSearch(event.target.value)} placeholder="Search gym name" autoComplete="off" />
        <label htmlFor="gym-crowd-filter">Filter</label>
        <select id="gym-crowd-filter" value={gymFilter} onChange={(event) => setGymFilter(event.target.value)}>
          <option value="all">All gyms</option>
          <option value="open">Open gyms</option>
          <option value="low">Lower crowd · 1–30%</option>
          <option value="moderate">Moderate · 31–70%</option>
          <option value="busy">Busy · 71–100%</option>
          <option value="unknown">0% reported</option>
          <option value="closed">Closed</option>
        </select>
        <span className="gym-filter-count">{visibleGyms.length} of {gymSnapshot.gyms.length} gyms</span>
      </div>}
      {!gymError && <div className="gym-grid">
        {gymLoading && !gymSnapshot ? Array.from({ length: 6 }, (_, i) => <div className="gym-card gym-loading" key={i}><span /><span /><span /></div>) : visibleGyms.map((gym) => {
          const closed = gym.isClosed;
          const tone = closed ? 'closed' : gym.capacityPercentage === 0 ? 'unknown' : gym.capacityPercentage <= 30 ? 'low' : gym.capacityPercentage <= 70 ? 'moderate' : 'busy';
          return <article className="gym-card" key={gym.id}>
            <div className="gym-card-top"><span className={`gym-dot ${tone}`} />{closed ? <span className="gym-state closed">Closed</span> : <span className={`gym-state ${tone}`}>{tone === 'unknown' ? '0% reported' : tone === 'low' ? 'Lower crowd' : tone === 'moderate' ? 'Moderate' : 'Busy'}</span>}</div>
            <h3>{gym.name}</h3>
            <div className="gym-capacity">{closed ? 'Closed' : `${gym.capacityPercentage}%`}<span>{closed ? 'facility status' : 'reported capacity'}</span></div>
          </article>;
        })}
      </div>}
      {!gymError && gymSnapshot && visibleGyms.length === 0 && <p className="gym-empty">No gyms match your search or filter. Try another option.</p>}
      {gymSnapshot && !gymError && <div className="gym-footnote"><span><Clock3 size={13} /> ActiveSG data updated {formatTime(gymSnapshot.updatedAt)} SGT</span><span>0% can mean closed or no recorded visitors. Confirm facility status on ActiveSG.</span></div>}
      <a className="gym-official-link" href="https://activesg.gov.sg/gym-pool-crowd" target="_blank" rel="noreferrer">Open ActiveSG crowd page <ExternalLink size={13} /></a>
    </section>

    <section className="info-grid">
      <article className="info-card reading-card"><div className="info-icon"><Activity size={18} /></div><div><h3>Two readings, different signals.</h3><p><strong>24-hour PSI</strong> combines multiple pollutants into an index. <strong>1-hour PM2.5</strong> measures fine particles in the air, in µg/m³. They use different averaging periods and aren’t interchangeable.</p></div></article>
      <article className="info-card advice-card"><div className="info-icon warm"><CloudSun size={18} /></div><div><h3>Plan with the full picture.</h3><p>Readings are a guide, not a health assessment. Follow official advice, especially if you’re sensitive to haze or have a respiratory condition.</p><a href="https://www.haze.gov.sg/" target="_blank" rel="noreferrer">Official haze guidance <ExternalLink size={13} /></a></div></article>
    </section>
    <footer><span>FITCHECK SG <i>·</i> MADE FOR YOUR NEXT MOVE</span><span>Official readings from <a href="https://data.gov.sg/datasets/d_fe37906a0182569d891506e815e819b7/view" target="_blank" rel="noreferrer">data.gov.sg <ExternalLink size={12} /></a></span></footer>
  </main>;
}

export default App;
