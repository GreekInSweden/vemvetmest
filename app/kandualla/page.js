'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabaseClient';
import { timeUntil, formatCountdown } from '../../lib/countdown';

function stockholmNow() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Stockholm' }));
}
function ymd(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function Dashboard() {
  const router = useRouter();
  const [loggedIn, setLoggedIn] = useState(false);
  const [username, setUsername] = useState('');
  const [isPaidActive, setIsPaidActive] = useState(false);
  const [launchAt, setLaunchAt] = useState(null);
  const [launchRemaining, setLaunchRemaining] = useState(null);

  useEffect(() => {
    if (!launchAt) return;
    const timer = setInterval(() => setLaunchRemaining(timeUntil(launchAt)), 1000);
    return () => clearInterval(timer);
  }, [launchAt]);

  const [daysUntilExpiry, setDaysUntilExpiry] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [categories, setCategories] = useState([]);
  const [lists, setLists] = useState([]);
  const [memberLists, setMemberLists] = useState([]);
  const [childLists, setChildLists] = useState([]);
  const [activeLeagues, setActiveLeagues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [libraryLists, setLibraryLists] = useState([]);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryCategory, setLibraryCategory] = useState('all');

  const [todayChallenge, setTodayChallenge] = useState(null);
  const [missedChallenges, setMissedChallenges] = useState([]);
  const [livesRemaining, setLivesRemaining] = useState(5);
  const [isFridayCatchup, setIsFridayCatchup] = useState(false);
  const [isSaturdayReveal, setIsSaturdayReveal] = useState(false);

  async function loadDailyChallenges(uid) {
    const now = stockholmNow();
    const isoWeekday = ((now.getDay() + 6) % 7) + 1;
    const todayStr = ymd(now);
    setIsFridayCatchup(isoWeekday === 6); // lördag = sista chansen
    setIsSaturdayReveal(isoWeekday === 7); // söndag = topplistan avslöjas

    const monday = new Date(now);
    monday.setDate(now.getDate() - (isoWeekday - 1));
    const mondayStr = ymd(monday);

    const { data: challenges } = await supabase
      .from('daily_challenges')
      .select('id, challenge_date, weekday')
      .gte('challenge_date', mondayStr)
      .lte('challenge_date', todayStr)
      .order('challenge_date');

    const rows = challenges || [];
    const ids = rows.map(c => c.id);

    let attemptedIds = new Set();
    if (ids.length) {
      const { data: attempts } = await supabase
        .from('daily_attempts')
        .select('daily_challenge_id')
        .eq('user_id', uid)
        .in('daily_challenge_id', ids);
      attemptedIds = new Set((attempts || []).map(a => a.daily_challenge_id));
    }

    const today = rows.find(c => c.challenge_date === todayStr);
    setTodayChallenge(today ? { ...today, attempted: attemptedIds.has(today.id) } : null);
    setMissedChallenges(rows.filter(c => c.challenge_date !== todayStr && !attemptedIds.has(c.id)));

    const yearStart = `${now.getFullYear()}-01-01`;
    const { count } = await supabase
      .from('daily_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('used_life', true)
      .gte('created_at', yearStart);
    const { count: purchasedCount } = await supabase
      .from('life_purchases')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('activated', true)
      .gte('created_at', yearStart);
    setLivesRemaining(Math.max(0, 5 + (purchasedCount || 0) - (count || 0)));
  }

  useEffect(() => {
    async function load() {
      const { data: sessionData } = await supabase.auth.getSession();

      // Spelen (featured) hämtas alltid, inloggad eller ej - det här är
      // skyltfönstret som ska sälja in kontot, inte gömmas bakom det.
      const { data: cats } = await supabase.from('categories').select('*').order('sort_order');
      const { data: gameLists } = await supabase
        .from('game_lists')
        .select('id, slug, title, subtitle, category_id')
        .eq('featured', true)
        .order('sort_order');
      setCategories(cats || []);
      setLists(gameLists || []);

      if (!sessionData.session) {
        setLoggedIn(false);
        setLoading(false);
        return;
      }
      setLoggedIn(true);
      const uid = sessionData.session.user.id;

      const { data: memberGames } = await supabase
        .from('game_lists')
        .select('id, slug, title, subtitle, category_id')
        .eq('member_exclusive', true)
        .order('sort_order');
      setMemberLists(memberGames || []);

      const { data: profile } = await supabase
        .from('profiles')
        .select('username, is_admin, is_semi_admin, paid_until, child_package_id')
        .eq('id', uid)
        .single();

      if (profile?.child_package_id) {
        const { data: pkg } = await supabase.from('child_packages').select('paid_until').eq('id', profile.child_package_id).single();
        const todayStr = ymd(stockholmNow());
        const childActive = !!pkg?.paid_until && pkg.paid_until >= todayStr;
        if (childActive) {
          const { data: childGames } = await supabase
            .from('game_lists')
            .select('id, slug, title, subtitle')
            .eq('child_package', true)
            .order('sort_order');
          setChildLists(childGames || []);
        }
      }

      setUsername(profile?.username || '');
      setIsAdmin(!!profile?.is_admin || !!profile?.is_semi_admin);

      const todayStr = ymd(stockholmNow());
      const paidUntil = profile?.paid_until || null;
      // Fulla admins (inte semi-admins) ser allt betalt innehåll
      // automatiskt, utan att behöva ha ett eget aktivt medlemskap.
      const active = !!profile?.is_admin || (!!paidUntil && paidUntil >= todayStr);
      setIsPaidActive(active);
      if (active && paidUntil) {
        const daysLeft = Math.round((new Date(paidUntil) - new Date(todayStr)) / 86400000);
        if (daysLeft <= 5) setDaysUntilExpiry(daysLeft);
      }

      // Lanseringsnedräkning: medlemsspelen hålls dolda för alla
      // (även betalande) fram tills klockan slår noll. Admin ser allt.
      if (!profile?.is_admin) {
        const { data: settingsRow } = await supabase.from('app_settings').select('launch_at').eq('id', 1).single();
        if (settingsRow?.launch_at) {
          const remain = timeUntil(settingsRow.launch_at);
          if (remain) {
            setLaunchAt(settingsRow.launch_at);
            setLaunchRemaining(remain);
          }
        }
      }

      const { data: memberships } = await supabase
        .from('league_members')
        .select('leagues(id, name, status, invite_code)')
        .eq('user_id', uid);
      const rows = (memberships || []).map(m => m.leagues).filter(Boolean);
      setActiveLeagues(rows.filter(l => l.status === 'approved'));

      // Medlemsbiblioteket: alla spel utom barnpaketets. Gratisspelen
      // (Synliga + Medlemsspel) ingår alltid. Övriga spel ingår när de
      // är Testade. Spel i Dagens-utmaning-poolen hålls tillbaka tills
      // de använts i en tidigare vecka, så ingen kan öva på en kommande
      // eller missad utmaning i förväg.
      const { data: allGames } = await supabase
        .from('game_lists')
        .select('id, slug, title, subtitle, category_id, featured, member_exclusive, daily_pool, tested, sort_order')
        .or('child_package.is.null,child_package.eq.false')
        .order('sort_order');
      const nowSt = stockholmNow();
      const weekday = ((nowSt.getDay() + 6) % 7) + 1;
      const mondayDate = new Date(nowSt);
      mondayDate.setDate(nowSt.getDate() - (weekday - 1));
      const { data: pastChallenges } = await supabase
        .from('daily_challenges')
        .select('list_id')
        .lt('challenge_date', ymd(mondayDate));
      const usedPool = new Set((pastChallenges || []).map(r => r.list_id));
      setLibraryLists((allGames || []).filter(g =>
        g.featured || g.member_exclusive || (g.daily_pool ? usedPool.has(g.id) : g.tested)
      ));

      if (active) {
        await loadDailyChallenges(uid);
      }
      setLoading(false);
    }
    load();
  }, [router]);

  async function handleLogout() {
    await supabase.auth.signOut();
    router.push('/login');
  }

  if (loading) {
    return <div className="wrap"><p className="subhead">Laddar…</p></div>;
  }

  const showLibrary = loggedIn && isPaidActive && !launchAt;
  const lockedExtraCount = libraryLists.filter(g => !g.featured && !g.member_exclusive).length;
  const searchTerm = librarySearch.trim().toLowerCase();
  const filteredLibrary = libraryLists.filter(g =>
    (libraryCategory === 'all' || String(g.category_id) === libraryCategory) &&
    (!searchTerm || g.title.toLowerCase().includes(searchTerm) || (g.subtitle || '').toLowerCase().includes(searchTerm))
  );

  return (
    <div className="wrap">
      <div className="topbar">
        {loggedIn ? (
          <>
            <div className="user">Inloggad som <b style={{ color: 'var(--amber-glow)' }}>{username}</b></div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <a className="btn btn-ghost" href="/profil">Min profil</a>
              <a className="btn btn-ghost" href="/topplistor">Topplistor</a>
              <a className="btn btn-ghost" href="/party">Party</a>
              {isAdmin && <a className="btn btn-ghost" href="/admin">Admin</a>}
              <button className="btn btn-ghost" onClick={handleLogout}>Logga ut</button>
            </div>
          </>
        ) : (
          <>
            <div className="user">Testa gratisspelen nedan — inget konto behövs</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <a className="btn btn-ghost" href="/login">Logga in</a>
              <a className="btn btn-primary" style={{ width: 'auto' }} href="/signup">Skapa konto</a>
            </div>
          </>
        )}
      </div>

      <header style={{ textAlign: 'center', marginBottom: 10 }}>
        <div className="eyebrow">Skriv &middot; Gissa &middot; Fyll listan</div>
        <h1 className="brand">Kan Du Alla</h1>
        <p className="subhead">Välj ett spel — fler kategorier och listor läggs till löpande.</p>
      </header>

      {/* ==== ANONYMA BESÖKARE: säljande CTA DIREKT efter rubriken, innan
           spelen - ny besökare ska se vad Kan Du Alla faktiskt erbjuder
           tidigt. Inloggade (betalande eller ej) ser den här ALDRIG -
           de har redan spelen som första anhalt istället. ==== */}
      {!loggedIn && (
        <div className="upgrade-card" style={{ marginBottom: 30 }}>
          <span className="upgrade-badge">Obegränsad tillgång</span>
          <div className="upgrade-title">Vill du tävla på riktigt?</div>
          <p className="subhead" style={{ maxWidth: 520, marginBottom: 0 }}>
            Alla spel i biblioteket, 104 nya utmaningar om året — två färska varje vecka, dolda tills du klickar in.
            Skapa egna ligor med kollegorna och jaga topplistan.
          </p>
          <ul className="upgrade-perks">
            <li>✓ <b>Dagens utmaning</b> — måndag och fredag, hela året</li>
            <li>✓ <b>Lördag</b> är sista chansen att lösa in ett liv om du missat något</li>
            <li>✓ <b>Egna privata ligor</b> med vänner och kollegor</li>
            <li>✓ <b>Topplistor</b> — avslöjas varje söndag, totalt, per liga och per omgång</li>
          </ul>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 18, flexWrap: 'wrap' }}>
            <div>
              <div className="upgrade-price">29 kr<span> / månad</span></div>
              <div className="subhead" style={{ fontSize: 12, marginTop: 2 }}>eller 299 kr för hela året</div>
            </div>
            <a href="/prenumerera" className="btn btn-primary" style={{ width: 'auto', padding: '13px 26px' }}>
              Bli medlem →
            </a>
          </div>
        </div>
      )}

      {/* ==== BETALANDE MEDLEMMAR: allt medlemskapet ger tillgång till, överst ==== */}
      {loggedIn && isPaidActive && launchAt && (
        <div className="panel" style={{ marginBottom: 24, border: '2px solid var(--amber)', textAlign: 'center' }}>
          <span className="upgrade-badge">Lanseras snart</span>
          <div className="upgrade-title" style={{ marginTop: 6 }}>Medlemsspel, Dagens utmaning och Topplistor öppnar om</div>
          <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 32, color: 'var(--amber-glow)', margin: '10px 0' }}>
            {launchRemaining ? formatCountdown(launchRemaining) : '00:00'}
          </div>
          <p className="subhead" style={{ margin: 0 }}>Du är redan medlem — allt öppnas automatiskt, ingen ny åtgärd behövs.</p>
        </div>
      )}

      {loggedIn && isPaidActive && !launchAt && (
        <>
          {daysUntilExpiry !== null && (
            <div className="panel" style={{ marginBottom: 16, border: '1px solid var(--amber)' }}>
              <div className="subhead">
                Ditt medlemskap går ut om <b style={{ color: 'var(--amber-glow)' }}>{daysUntilExpiry} {daysUntilExpiry === 1 ? 'dag' : 'dagar'}</b>.{' '}
                <a href="/prenumerera">Förnya här</a> för att inte tappa åtkomsten.
              </div>
            </div>
          )}

          {activeLeagues.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginBottom: 10 }}>
              {activeLeagues.map(l => (
                <a key={l.id} href="/profil" className="stat" style={{ textDecoration: 'none', color: 'var(--text)' }}>
                  🏆 {l.name}
                </a>
              ))}
            </div>
          )}

          {todayChallenge && (
            <>
              <div className="cat-title" style={{ marginTop: 30 }}>Dagens utmaning</div>
              <a
                href={todayChallenge.attempted ? '#' : `/daily/${todayChallenge.id}`}
                className="panel"
                style={{
                  display: 'block', marginBottom: 20, textDecoration: 'none', color: 'inherit',
                  border: '1px solid var(--amber)', cursor: todayChallenge.attempted ? 'default' : 'pointer'
                }}
                onClick={e => { if (todayChallenge.attempted) e.preventDefault(); }}
              >
                <div className="eyebrow">{todayChallenge.weekday} &middot; spelas bara idag</div>
                <div style={{ fontFamily: "'Oswald', sans-serif", textTransform: 'uppercase', fontSize: 22, color: 'var(--amber-glow)', margin: '4px 0' }}>
                  Dagens Utmaning
                </div>
                <div className="subhead">
                  {todayChallenge.attempted ? 'Redan spelat idag ✓' : 'Ämnet avslöjas när du klickar in — ingen förhandstitt'}
                </div>
              </a>
            </>
          )}

          {isFridayCatchup && missedChallenges.length > 0 && (
            <>
              <div className="cat-title">Lördag — sista chansen den här veckan</div>
              <p className="subhead" style={{ marginBottom: 10 }}>
                Du har <b style={{ color: 'var(--amber-glow)' }}>{livesRemaining}</b> liv kvar i år.
                Imorgon (söndag) avslöjas veckans resultat för alla — sista chansen att hänga med idag.
              </p>
              <div className="list-grid" style={{ marginBottom: 20 }}>
                {missedChallenges.map(c => (
                  <a
                    key={c.id}
                    href={livesRemaining > 0 ? `/daily/${c.id}` : '#'}
                    className="plaque"
                    style={{ opacity: livesRemaining > 0 ? 1 : 0.5, cursor: livesRemaining > 0 ? 'pointer' : 'default' }}
                    onClick={e => { if (livesRemaining <= 0) e.preventDefault(); }}
                  >
                    <span className="tag">{c.weekday} &middot; {c.challenge_date}</span>
                    {livesRemaining > 0 ? 'Missat pass — använd ett liv' : 'Missat pass'}
                  </a>
                ))}
              </div>
            </>
          )}

          {isSaturdayReveal && (
            <a
              href="/topplistor"
              className="panel"
              style={{
                display: 'block', marginBottom: 20, textDecoration: 'none', color: 'inherit',
                border: '1px solid var(--amber)'
              }}
            >
              <div className="eyebrow">Söndag &middot; veckans resultat</div>
              <div style={{ fontFamily: "'Oswald', sans-serif", textTransform: 'uppercase', fontSize: 20, color: 'var(--amber-glow)', margin: '4px 0' }}>
                Se var du hamnade →
              </div>
              <div className="subhead">Måndagens och fredagens ämnen är nu avslöjade i topplistan.</div>
            </a>
          )}
        </>
      )}

      {/* ==== INLOGGAD MEN INTE BETALANDE: kompakt låsruta, INTE hela CTA-kortet ==== */}
      {loggedIn && !isPaidActive && (
        <>
          <div className="cat-title" style={{ marginTop: 30 }}>Dagens utmaning</div>
          <a
            href="/prenumerera"
            className="upgrade-card"
            style={{ display: 'block', marginBottom: 20, textDecoration: 'none', color: 'inherit', padding: '20px 24px' }}
          >
            <span className="upgrade-badge">Kräver medlemskap</span>
            <div style={{ fontFamily: "'Oswald', sans-serif", textTransform: 'uppercase', fontSize: 20, color: 'var(--amber-glow)', margin: '6px 0' }}>
              Lås upp Dagens Utmaning →
            </div>
            <div className="subhead">
              Som medlem får du {lockedExtraCount > 0 ? <b style={{ color: 'var(--amber-glow)' }}>{lockedExtraCount} spel till</b> : 'alla spel'}, Dagens utmaning, ligor och topplistor. Tryck här för att bli medlem.
            </div>
          </a>
        </>
      )}

      {/* ==== BARNPAKET: permanenta spel för konton som löst in en kod ==== */}
      {loggedIn && childLists.length > 0 && (
        <>
          <div className="cat-title" style={{ marginTop: 0, color: '#e0b37f' }}>Dina barnpaket-spel</div>
          <p className="subhead" style={{ marginBottom: 12 }}>
            Låst upp genom en aktiv barnpaket-prenumeration (99 kr/år, 49 kr för betalande medlemmar) — biblioteket växer med 50 nya spel varje år ni förnyar.
          </p>
          <div className="list-grid" style={{ marginBottom: 10 }}>
            {childLists.map(l => (
              <a key={l.id} className="plaque" href={`/play/${l.slug}`} style={{ borderColor: '#e0b37f' }}>
                <span className="tag" style={{ background: 'transparent', color: '#e0b37f', opacity: 0.85, padding: 0 }}>Barnpaket</span>
                {l.title}
              </a>
            ))}
          </div>
        </>
      )}

      {/* ==== MEDLEMSSPEL: gratis men kräver konto, roterar månadsvis.
           Visas FÖRE de vanliga övningsspelen - ska kännas som en synlig
           belöning för att ha skapat konto, inte något man hittar efter
           att ha scrollat förbi det alla redan ser. ==== */}
      {loggedIn && !showLibrary && memberLists.length > 0 && (
        <>
          <div className="cat-title" style={{ marginTop: loggedIn && isPaidActive ? 30 : 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: '#8fb3e6' }}>Medlemsspel — den här månaden</span>
          </div>
          <p className="subhead" style={{ marginBottom: 12 }}>
            Gratis eftersom du har ett konto, men bara tillgängliga en begränsad tid — byts ut nästa månad.
          </p>
          <div className="list-grid" style={{ marginBottom: 10 }}>
            {memberLists.map(l => (
              <a key={l.id} className="plaque" href={`/play/${l.slug}`} style={{ borderColor: '#8fb3e6' }}>
                <span className="tag" style={{ background: 'transparent', color: '#8fb3e6', opacity: 0.85, padding: 0 }}>Medlemsspel</span>
                {l.title}
              </a>
            ))}
          </div>
        </>
      )}

      {/* ==== MEDLEMSBIBLIOTEK: alla spel för betalande medlemmar ==== */}
      {showLibrary && (
        <>
          <div className="cat-title" style={{ marginTop: 30 }}>Alla spel ({libraryLists.length})</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            <input
              className="field"
              style={{ flex: '2 1 200px', margin: 0 }}
              placeholder="Sök bland alla spel…"
              value={librarySearch}
              onChange={e => setLibrarySearch(e.target.value)}
            />
            <select
              className="field"
              style={{ flex: '1 1 150px', margin: 0 }}
              value={libraryCategory}
              onChange={e => setLibraryCategory(e.target.value)}
            >
              <option value="all">Alla kategorier</option>
              {categories.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
            </select>
          </div>
          {filteredLibrary.length === 0 && <p className="subhead">Inga spel matchar sökningen.</p>}
          {[...categories, { id: null, name: 'Övrigt' }].map(cat => {
            const catLists = filteredLibrary.filter(l => (cat.id === null ? !categories.some(c => c.id === l.category_id) : l.category_id === cat.id));
            if (catLists.length === 0) return null;
            return (
              <div key={cat.id ?? 'ovrigt'}>
                <div className="cat-title">{cat.name}</div>
                <div className="list-grid">
                  {catLists.map(l => (
                    <a key={l.id} className="plaque" href={`/play/${l.slug}`}>
                      <span className="tag">{cat.name}</span>
                      {l.title}
                    </a>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}

      {/* ==== GRATIS ÖVNINGSSPEL: synliga direkt för alla, inloggad eller ej ==== */}
      {!showLibrary && <div className="cat-title" style={{ marginTop: (loggedIn && isPaidActive) || (loggedIn && memberLists.length > 0) ? 30 : 0 }}>Övningsspel</div>}
      {!showLibrary && lists.length === 0 && (
        <p className="subhead" style={{ marginBottom: 20 }}>
          Inga övningsspel är valda att synas just nu.
        </p>
      )}
      {!showLibrary && categories.map(cat => {
        const catLists = lists.filter(l => l.category_id === cat.id);
        if (catLists.length === 0) return null;
        return (
          <div key={cat.id}>
            <div className="cat-title">{cat.name}</div>
            <div className="list-grid">
              {catLists.map(l => (
                <a key={l.id} className="plaque" href={`/play/${l.slug}`}>
                  <span className="tag">{cat.name}</span>
                  {l.title}
                </a>
              ))}
            </div>
          </div>
        );
      })}

      <footer className="site">
        {loggedIn
          ? <>Vill du skapa eller gå med i en liga? Det gör du under <a href="/profil">Min profil</a>.</>
          : <>Redo att tävla på riktigt? <a href="/signup">Skapa ett konto</a> — tar under en minut.</>
        }
        <div style={{ marginTop: 8, fontSize: 11.5 }}>
          <a href="/villkor">Villkor</a> &middot; <a href="/integritetspolicy">Integritetspolicy</a>
        </div>
      </footer>
    </div>
  );
}
