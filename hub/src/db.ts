import { DatabaseSync } from 'node:sqlite'

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      side TEXT NOT NULL,
      lane TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      est_minutes INTEGER,
      first_step TEXT,
      created_at TEXT NOT NULL,
      done_at TEXT
    );
    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      side TEXT NOT NULL,
      name TEXT NOT NULL,
      value REAL,
      unit TEXT,
      kcal REAL,
      protein_g REAL,
      carbs_g REAL,
      fat_g REAL,
      photo_path TEXT,
      raw TEXT NOT NULL,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER,
      side TEXT NOT NULL,
      lane TEXT,
      planned_min INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      notified INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS xp_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reason TEXT NOT NULL,
      points INTEGER NOT NULL,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS judgments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      question TEXT NOT NULL,
      version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      answer TEXT NOT NULL,
      model TEXT NOT NULL,
      action TEXT NOT NULL,
      record_type TEXT NOT NULL,
      record_id INTEGER NOT NULL,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      judgment_id INTEGER NOT NULL REFERENCES judgments(id),
      field TEXT NOT NULL,
      from_value TEXT NOT NULL,
      to_value TEXT NOT NULL,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS captures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      raw TEXT NOT NULL,
      at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new'
    );
    CREATE TABLE IF NOT EXISTS hub_replies (
      telegram_message_id INTEGER PRIMARY KEY,
      entry_keys TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      side TEXT NOT NULL,            -- 'work' | 'life'
      lane TEXT,                     -- 'client' | 'own' | null (work only)
      kind TEXT NOT NULL,            -- 'ping' = Telegram message; 'task' = creates a task when due
      due_at TEXT NOT NULL,          -- next due, ISO UTC
      repeat TEXT,                   -- JSON {"days":["mon",...],"time":"HH:MM"} London time, or null = one-off
      status TEXT NOT NULL DEFAULT 'open',   -- 'open' | 'done' | 'dropped'
      created_at TEXT NOT NULL,
      last_fired_at TEXT
    );
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,            -- 'note' | 'link' | 'idea'
      side TEXT NOT NULL,            -- 'work' | 'life'
      text TEXT NOT NULL,            -- what the owner sent
      url TEXT, title TEXT, summary TEXT,   -- links only (summary may be null if the fetch failed)
      log_id INTEGER,                -- the logs row (kind 'note') this mirrors, so removal by reply also removes the item
      at TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(text, title, summary, content='items', content_rowid='id');
    CREATE TRIGGER IF NOT EXISTS items_ai AFTER INSERT ON items BEGIN
      INSERT INTO items_fts(rowid, text, title, summary) VALUES (new.id, new.text, new.title, new.summary);
    END;
    CREATE TRIGGER IF NOT EXISTS items_ad AFTER DELETE ON items BEGIN
      INSERT INTO items_fts(items_fts, rowid, text, title, summary) VALUES ('delete', old.id, old.text, old.title, old.summary);
    END;
    CREATE TRIGGER IF NOT EXISTS items_au AFTER UPDATE ON items BEGIN
      INSERT INTO items_fts(items_fts, rowid, text, title, summary) VALUES ('delete', old.id, old.text, old.title, old.summary);
      INSERT INTO items_fts(rowid, text, title, summary) VALUES (new.id, new.text, new.title, new.summary);
    END;
    CREATE TABLE IF NOT EXISTS research_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL,
      title TEXT NOT NULL,
      heading TEXT NOT NULL,
      text TEXT NOT NULL,
      mtime INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS research_chunks_path ON research_chunks(path);
    CREATE VIRTUAL TABLE IF NOT EXISTS research_fts USING fts5(title, heading, text, content='research_chunks', content_rowid='id');
    CREATE TRIGGER IF NOT EXISTS research_ai AFTER INSERT ON research_chunks BEGIN
      INSERT INTO research_fts(rowid, title, heading, text) VALUES (new.id, new.title, new.heading, new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS research_ad AFTER DELETE ON research_chunks BEGIN
      INSERT INTO research_fts(research_fts, rowid, title, heading, text) VALUES ('delete', old.id, old.title, old.heading, old.text);
    END;
    CREATE TABLE IF NOT EXISTS watch_stress (
      day TEXT PRIMARY KEY,
      hourly TEXT NOT NULL,          -- JSON, 24 numbers 0-100 (0 = no reading)
      current INTEGER,
      current_at TEXT,               -- ISO UTC of the current reading
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,          -- JSON of the task or reminder action
      label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      done_at TEXT
    );
    CREATE TABLE IF NOT EXISTS bubbles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      proposal_id INTEGER,
      created_at TEXT NOT NULL,
      shown_at TEXT,
      expires_at TEXT NOT NULL,
      answered_at TEXT,
      outcome TEXT                   -- yes | no | replaced | skipped:<reason>; null = not answered
    );
    CREATE TABLE IF NOT EXISTS mood_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mood TEXT NOT NULL,
      text TEXT NOT NULL,
      at TEXT NOT NULL,
      rating TEXT
    );
    CREATE INDEX IF NOT EXISTS mood_lines_mood_at ON mood_lines(mood, at);
    CREATE TABLE IF NOT EXISTS reviews (
      week TEXT PRIMARY KEY,         -- London Monday YYYY-MM-DD
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE TABLE IF NOT EXISTS mail (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      gmail_id TEXT UNIQUE NOT NULL,
      thread_id TEXT NOT NULL,
      from_addr TEXT NOT NULL,
      from_name TEXT,
      subject TEXT NOT NULL,
      received_at TEXT NOT NULL,
      side TEXT NOT NULL,
      project TEXT,
      action TEXT NOT NULL,
      deadline INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',   -- 'open' | 'done' | 'undone'
      draft_id TEXT,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mail_dates (
      id INTEGER PRIMARY KEY,
      mail_id INTEGER,
      kind TEXT NOT NULL,
      what TEXT NOT NULL,
      day TEXT NOT NULL,
      time TEXT,
      status TEXT NOT NULL DEFAULT 'new',    -- 'new' | 'sent' | 'added' | 'ignored'
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      author TEXT,
      mail_id INTEGER REFERENCES mail(id),
      status TEXT NOT NULL DEFAULT 'want',   -- 'want' (Not started) | 'reading' | 'paused' | 'read' | 'dropped'
      at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS books_unique ON books(lower(title), lower(coalesce(author, '')));
    CREATE TABLE IF NOT EXISTS dailies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      days TEXT NOT NULL DEFAULT '["mon","tue","wed","thu","fri","sat","sun"]',
      position INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS daily_ticks (
      daily_id INTEGER NOT NULL REFERENCES dailies(id),
      day TEXT NOT NULL,
      at TEXT NOT NULL,
      PRIMARY KEY (daily_id, day)
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS phone_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, message TEXT NOT NULL, title TEXT, priority INTEGER, click TEXT, expires_at INTEGER NOT NULL, sent_at INTEGER, granted_at INTEGER, acked_at INTEGER, via TEXT, phone_state TEXT, fallback_tried_at INTEGER); -- text alerts for the Brixo app (src/phoneAlerts.ts). times are epoch ms; via app|ntfy|expired, null = open; kept 14 days
    CREATE TABLE IF NOT EXISTS tracked (id INTEGER PRIMARY KEY AUTOINCREMENT, start TEXT NOT NULL, end TEXT NOT NULL, source TEXT NOT NULL, key TEXT NOT NULL, created_at TEXT NOT NULL, label TEXT); -- work time found by itself (src/track.ts). source claude|meeting|checkin|pc; key = project folder | event id | choice | PC group (src/pc.ts); lane is resolved at read time; label = meeting title | window title
    CREATE INDEX IF NOT EXISTS tracked_start ON tracked(start);
    CREATE TABLE IF NOT EXISTS track_offsets (file TEXT PRIMARY KEY, bytes INTEGER NOT NULL); -- how far each Claude transcript has been read
    CREATE TABLE IF NOT EXISTS lily_sessions (id INTEGER PRIMARY KEY, name TEXT, pane TEXT, cwd TEXT, text TEXT, status TEXT, started_at TEXT); -- Claude sessions Lily started; status starting|running|failed|stopped
    CREATE TABLE IF NOT EXISTS session_info (session_id TEXT PRIMARY KEY, name TEXT, last_active TEXT, last_prompt_at TEXT, named_at TEXT); -- Claude session name (from its conversation) and last real message time
    CREATE TABLE IF NOT EXISTS bot_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, method TEXT NOT NULL, text TEXT NOT NULL); -- what Hub's bot sent to Telegram, kept 30 days; read by sessions, not the app
    CREATE TABLE IF NOT EXISTS lily_turns (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, source TEXT NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, untrusted INTEGER NOT NULL DEFAULT 0); -- one conversation across Telegram, the app, voice and sessions; kept 30 days. source telegram|app|talk|say|push, who james|lily
    CREATE INDEX IF NOT EXISTS lily_turns_at ON lily_turns(at);
    CREATE TABLE IF NOT EXISTS lily_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, untrusted INTEGER NOT NULL DEFAULT 1); -- what Lily did or finished; untrusted 0 only when the text is all code constants, numbers, times or his own words (src/events.ts)
    CREATE INDEX IF NOT EXISTS lily_events_at ON lily_events(at);
    CREATE TABLE IF NOT EXISTS lily_digest (day TEXT PRIMARY KEY, at TEXT NOT NULL, text TEXT NOT NULL); -- the day digest, one row per London day (src/digest.ts)
    CREATE TABLE IF NOT EXISTS instant_phrases (phrase TEXT PRIMARY KEY, action TEXT NOT NULL, ok INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL); -- the talk instant lane: a normalised phrase that ran one device action ok twice (src/instant.ts); a lamp rename clears the rows naming it
    CREATE TABLE IF NOT EXISTS lily_memory (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, text TEXT NOT NULL); -- facts the owner told Lily to remember, in his words
    CREATE TABLE IF NOT EXISTS lily_sent_media (pane TEXT NOT NULL, path TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (pane, path)); -- files already sent to a session pane
    CREATE TABLE IF NOT EXISTS foods (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]', unit TEXT NOT NULL, kcal REAL NOT NULL, protein_g REAL NOT NULL DEFAULT 0, carbs_g REAL NOT NULL DEFAULT 0, fat_g REAL NOT NULL DEFAULT 0, fibre_g REAL NOT NULL DEFAULT 0, at TEXT NOT NULL); -- the owner's saved foods and recipes; one row is one unit (slice, pot, whole dish)
    CREATE TABLE IF NOT EXISTS grocery_orders (id INTEGER PRIMARY KEY, at TEXT NOT NULL, items TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'asked'); -- a grocery-order screenshot: items = JSON GroceryItem[]; status asked | adding | added | advised
    CREATE TABLE IF NOT EXISTS kitchen (id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL COLLATE NOCASE UNIQUE, qty TEXT, at TEXT NOT NULL); -- what is in his kitchen right now
    CREATE TABLE IF NOT EXISTS shopping (id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL COLLATE NOCASE UNIQUE, qty TEXT, at TEXT NOT NULL); -- what he needs to buy; bought moves a row to kitchen
    CREATE TABLE IF NOT EXISTS voice_usage (day TEXT PRIMARY KEY, chars INTEGER NOT NULL); -- ElevenLabs characters spoken per London day
    CREATE TABLE IF NOT EXISTS turn_timing (at TEXT NOT NULL, turn TEXT NOT NULL, path TEXT NOT NULL, stage TEXT NOT NULL, ms INTEGER NOT NULL); -- per-stage ms of one chat/voice turn (src/timing.ts); stage names and ms only, kept 14 days. path app|telegram|talk
    CREATE TABLE IF NOT EXISTS steps (day TEXT PRIMARY KEY, count INTEGER NOT NULL, at TEXT NOT NULL); -- London day; partial totals only grow
    CREATE TABLE IF NOT EXISTS vitals (type TEXT NOT NULL, time TEXT NOT NULL, value REAL NOT NULL, min REAL, max REAL, PRIMARY KEY (type, time)); -- hr hrv spo2 resp skin_temp rhr watch_kcal (one a day, stamped noon); time = UTC ISO
    CREATE TABLE IF NOT EXISTS sleep_sessions (start TEXT PRIMARY KEY, end TEXT NOT NULL, duration_s INTEGER NOT NULL, stages TEXT NOT NULL); -- stages: JSON [{stage,start,end}]
    CREATE TABLE IF NOT EXISTS exercise_sessions (start TEXT PRIMARY KEY, end TEXT NOT NULL, type TEXT NOT NULL, title TEXT);
    CREATE TABLE IF NOT EXISTS laptop_routines (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, steps TEXT, plan TEXT, source_words TEXT, repeat TEXT, next_due TEXT, paused_step INTEGER, paused_at TEXT, created_at TEXT NOT NULL, last_run_at TEXT, last_result TEXT); -- Brixo's laptop routines (src/routines.ts). steps = JSON [{tool, el:{name,type,nth}, ...}] recorded by meaning, plan = JSON [one spoken line each]; one of the two is null. Only element names from the snapshot and his own words
    CREATE TABLE IF NOT EXISTS laptop_recipes (words TEXT PRIMARY KEY, steps TEXT NOT NULL, saved_at TEXT NOT NULL, used_at TEXT, uses INTEGER NOT NULL DEFAULT 0, fails INTEGER NOT NULL DEFAULT 0); -- Brixo's laptop recipes (src/routines.ts): a desk job that fully worked, saved under his normalised words and replayed with no AI on an exact match. steps = JSON [Step]; never allow rules
    CREATE TABLE IF NOT EXISTS laptop_allow (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, routine_id INTEGER, app TEXT NOT NULL, word TEXT, created_at TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0, last_used TEXT); -- "allow from now on" rules (src/laptopAllow.ts). kind = routine|button|app; app = lowercase exe; word = final word (null for kind app). routine_id = laptop_routines.id
    CREATE TABLE IF NOT EXISTS laptop_allow_log (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER, label TEXT NOT NULL, at TEXT NOT NULL, routine_id INTEGER, app TEXT NOT NULL, element TEXT NOT NULL); -- every press a rule (or allow-all, rule_id NULL) allowed; newest 20 kept; never the window title
    CREATE TABLE IF NOT EXISTS laptop_asks (id INTEGER PRIMARY KEY AUTOINCREMENT, routine_id INTEGER, app TEXT NOT NULL, word TEXT NOT NULL, element TEXT NOT NULL, at TEXT NOT NULL, grantable INTEGER NOT NULL DEFAULT 0, browser INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0); -- every ask the owner was asked (or a scheduled run paused at); newest 20 kept; "allow that" = the newest under 30 minutes old. grantable = a rule may ever press it; used = a rule was saved from it
  `)
  // Columns added after first release: idempotent, guarded by table_info.
  const addColumn = (table: string, col: string, def: string) => {
    if (!(db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`)
  }
  db.exec("UPDATE grocery_orders SET status = 'asked' WHERE status = 'adding'") // a restart killed the job: Ordered can be tapped again
  addColumn('foods', 'source', 'TEXT') // 'label' | 'estimate' for a food saved from a grocery order; null for the rest
  // 1 = stays quiet unless he is behind the water line. Open drink reminders take it once, when the column arrives.
  const hadBelowWater = (db.prepare('PRAGMA table_info(reminders)').all() as { name: string }[]).some((c) => c.name === 'below_water')
  addColumn('lily_events', 'untrusted', 'INTEGER NOT NULL DEFAULT 1') // rows from before this column are treated as untrusted
  addColumn('reminders', 'below_water', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('bubbles', 'event_id', 'TEXT') // a meeting bubble's calendar event id: one bubble per event
  // Once, when the pop-up got its own switch: a saved "water nudges off" covered the pop-up too, so it stays off.
  if (!(db.prepare('PRAGMA table_info(bubbles)').all() as { name: string }[]).some((c) => c.name === 'push')) db.exec("INSERT OR IGNORE INTO settings (key, value) SELECT 'bubble_water', value FROM settings WHERE key = 'water_nudge'")
  addColumn('bubbles', 'push', 'TEXT') // a note's phone push as JSON (src/deskFirst.ts)
  if (!hadBelowWater) db.exec("UPDATE reminders SET below_water = 1 WHERE status = 'open' AND text LIKE 'Drink water%'")
  addColumn('laptop_asks', 'grantable', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('laptop_asks', 'browser', 'INTEGER NOT NULL DEFAULT 1')
  addColumn('laptop_asks', 'used', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('tasks', 'pinned_day', 'TEXT')     // London YYYY-MM-DD this task is one of today's "pick 3"
  addColumn('tasks', 'parent_id', 'INTEGER')   // set on the 20-minute steps a task was broken into
  addColumn('tasks', 'important', 'INTEGER NOT NULL DEFAULT 0') // Robin flagged it; shown first, wins the clock
  addColumn('logs', 'veg_portions', 'REAL')     // 5 A Day portions in a meal; null on meals from before it was asked
  addColumn('logs', 'oily_fish', 'INTEGER')     // 1 when a meal has oily fish; null as above
  addColumn('logs', 'alcohol_units', 'REAL')    // UK units in a drink meal
  addColumn('mail', 'side_label', 'TEXT')       // 'work' | 'life' only when the model was sure; null = no side label was applied
  addColumn('lily_turns', 'plain', 'TEXT')      // her reply without the aside: what `understand` sees as history
  addColumn('lily_turns', 'media', 'TEXT')      // JSON [{kind:'photo'|'video'|'doc', path, name}] sent or received with the turn
  addColumn('lily_turns', 'keys', 'TEXT')       // JSON [{text, data}] buttons under the turn; null once used
  addColumn('lily_turns', 'reply_to', 'INTEGER') // the Lily turn Robin swiped to reply to
  addColumn('lily_turns', 'entry_keys', 'TEXT') // JSON entry keys this reply made, for the app's Undo; null once undone
  addColumn('lily_sessions', 'runner_token', 'TEXT')
  addColumn('lily_sessions', 'runner_started_at', 'TEXT')
  addColumn('lily_sessions', 'runner', "TEXT NOT NULL DEFAULT 'claude'")
  addColumn('lily_sessions', 'fallback_enabled', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('lily_sessions', 'quota_notice_at', 'TEXT')
  addColumn('lily_sessions', 'agent_session', 'TEXT') // the Claude session id, so a closed session can be resumed
  addColumn('logs', 'fibre_g', 'REAL')          // model estimate for a meal; null on older meals
  addColumn('logs', 'grams', 'REAL')            // model estimate of the meal's total weight; null on older meals
  addColumn('logs', 'is_drink', 'INTEGER')      // 1 when the meal is a drink; feeds the fullness score
  addColumn('tasks', 'chase_day', 'TEXT')       // London YYYY-MM-DD to ask whether it is done; null = not chased
  addColumn('tasks', 'chase_count', 'INTEGER NOT NULL DEFAULT 0') // times the 17:00 chase has asked about it
  addColumn('logs', 'demoted_from', 'TEXT')     // meal/habit/metric a removal turned into a note
  // Spoken alerts in the Brixo app (src/phoneAlerts.ts). audio is dropped after 1 h.
  addColumn('phone_alerts', 'audio', 'BLOB')
  addColumn('phone_alerts', 'clip_result', 'TEXT') // '' = has a clip, no outcome yet; null = a text row
  // Reading memory: where Robin is in each book, and what he has read (see src/bookMemory.ts).
  addColumn('books', 'series', 'TEXT')
  addColumn('books', 'series_no', 'REAL')
  addColumn('books', 'asin', 'TEXT')
  addColumn('books', 'source', "TEXT DEFAULT 'manual'")
  addColumn('books', 'pos_chapter', 'INTEGER')
  addColumn('books', 'pos_page', 'INTEGER')
  addColumn('books', 'pos_pct', 'REAL')
  addColumn('books', 'pos_at', 'TEXT')
  addColumn('books', 'pos_source', 'TEXT')      // 'photo' | 'chat' | 'audible' | 'kindle'
  addColumn('books', 'sort_order', 'REAL')     // his manual order inside a status group on the Read page
  addColumn('books', 'status_set_pct', 'REAL')       // the place when he last set a status by hand: a sync only moves want/paused past it
  addColumn('books', 'status_set_chapter', 'INTEGER')
  addColumn('books', 'status_set_at', 'TEXT')
  addColumn('books', 'recap', 'TEXT')
  addColumn('books', 'recap_key', 'TEXT')
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS books_asin ON books(asin);
    CREATE TABLE IF NOT EXISTS book_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES books(id), chapter INTEGER NOT NULL, page INTEGER, note TEXT NOT NULL, source TEXT NOT NULL, at TEXT); -- Lily's own-words note on a chapter; source photo|chat|web
    CREATE TABLE IF NOT EXISTS book_characters (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES books(id), name TEXT NOT NULL, look TEXT, at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS book_characters_unique ON book_characters(book_id, lower(name));
    CREATE TABLE IF NOT EXISTS book_undo (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL, prev_place TEXT, note_ids TEXT NOT NULL, fact_ids TEXT NOT NULL, at TEXT); -- what one book-page photo or chat place wrote, for Undo
    CREATE TABLE IF NOT EXISTS book_character_facts (id INTEGER PRIMARY KEY AUTOINCREMENT, character_id INTEGER NOT NULL REFERENCES book_characters(id), chapter INTEGER NOT NULL, page INTEGER, fact TEXT NOT NULL, at TEXT);
  `)
  addColumn('book_undo', 'new_place', 'TEXT')   // JSON place the action set; Undo restores the old place only if this is still current
  addColumn('book_undo', 'prev_status', 'TEXT')
  addColumn('book_undo', 'new_status', 'TEXT') // status right after the action; Undo restores prev_status only while this is still current
  addColumn('book_characters', 'look_src', 'TEXT') // 'research' once characterLook looked the character up on the web; an owner value = his own correction (never replaced); NULL = a guess from before
  addColumn('book_character_facts', 'look', 'TEXT') // the look rides on the fact, so it is hidden with it
  // Full-book research (src/bookResearch.ts): chapter summaries are book_notes with source 'research'; characters and places come from the same import.
  addColumn('books', 'total_chapters', 'INTEGER') // lets an Audible % become a chapter
  addColumn('books', 'tone', 'TEXT')              // the book's real tone, steers the comic style
  addColumn('book_notes', 'title', 'TEXT')
  addColumn('book_characters', 'aliases', 'TEXT') // JSON array
  addColumn('book_characters', 'first_chapter', 'INTEGER')
  addColumn('book_characters', 'description', 'TEXT')
  addColumn('book_characters', 'personality', 'TEXT') // Robin's own correction of who they are; NULL until he gives one (else the description stands in)
  addColumn('book_characters', 'research', 'INTEGER NOT NULL DEFAULT 0') // 1 = a research import made or updated this row
  addColumn('book_character_facts', 'source', 'TEXT') // 'research' for imported facts; NULL = photo or chat
  // When whole-book research was started for the book (tap or auto on Reading). Books he had already started, or that have research, count as done the day it arrived.
  const hadResearchAt = (db.prepare('PRAGMA table_info(books)').all() as { name: string }[]).some((c) => c.name === 'research_at')
  addColumn('books', 'research_at', 'TEXT')
  if (!hadResearchAt) db.exec("UPDATE books SET research_at = at WHERE status != 'want' OR id IN (SELECT book_id FROM book_notes WHERE source = 'research')")
  db.exec(`CREATE TABLE IF NOT EXISTS book_places (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES books(id), name TEXT NOT NULL, first_chapter INTEGER, description TEXT, at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS book_places_unique ON book_places(book_id, lower(name));`)
  // Reading companion (src/audibleLive.ts): Audible's chapter list per asin and every changed listening position.
  db.exec(`CREATE TABLE IF NOT EXISTS book_chapters (book_id INTEGER NOT NULL REFERENCES books(id), idx INTEGER NOT NULL, n INTEGER, title TEXT NOT NULL, start_ms INTEGER NOT NULL, length_ms INTEGER NOT NULL, PRIMARY KEY (book_id, idx));
    CREATE TABLE IF NOT EXISTS book_listens (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES books(id), at TEXT NOT NULL, position_ms INTEGER NOT NULL, heard_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS book_listens_book ON book_listens(book_id, id);`)
  db.exec(`CREATE TABLE IF NOT EXISTS book_briefs (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES books(id), at TEXT NOT NULL, chapter INTEGER NOT NULL, text TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS book_briefs_book ON book_briefs(book_id, id);`)
  db.exec(`CREATE TABLE IF NOT EXISTS book_chapter_briefs (book_id INTEGER NOT NULL REFERENCES books(id), chapter INTEGER NOT NULL, brief TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (book_id, chapter));`) // deep-dive scene brief per chapter, Lily's own words, <= 600 chars
  db.exec(`CREATE TABLE IF NOT EXISTS book_progress (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES books(id), character TEXT NOT NULL, chapter INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, at TEXT);
    CREATE INDEX IF NOT EXISTS book_progress_book ON book_progress(book_id, chapter);`)
  // Every talk turn reads each book's notes and each character's facts: without these, that is a full scan per character (~0.35 s a turn).
  db.exec(`CREATE INDEX IF NOT EXISTS book_character_facts_char ON book_character_facts(character_id);
    CREATE INDEX IF NOT EXISTS book_notes_book ON book_notes(book_id);`)
  db.exec(`CREATE TABLE IF NOT EXISTS release_alerts (asin TEXT PRIMARY KEY, title TEXT NOT NULL, series TEXT NOT NULL, series_no REAL, release_date TEXT, author TEXT, at TEXT NOT NULL, added INTEGER NOT NULL DEFAULT 0);`)
  addColumn('release_alerts', 'told', 'INTEGER NOT NULL DEFAULT 1') // 0 = recorded silently (baseline or a duplicate edition), never announced
  // Book art (see src/artDraw.ts, src/bookArt.ts): comics and single pictures, their panels, fixed character references, and every drawing attempt for the daily cap.
  db.exec(`
    CREATE TABLE IF NOT EXISTS book_art (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('scene','comic')), chapter INTEGER NOT NULL, upto_page INTEGER, style TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('making','ready','failed','short')), created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS book_panels (art_id INTEGER NOT NULL, n INTEGER NOT NULL, prompt TEXT NOT NULL, caption TEXT NOT NULL, bubbles TEXT NOT NULL DEFAULT '[]', path TEXT, status TEXT NOT NULL CHECK(status IN ('making','ready','failed')), PRIMARY KEY (art_id, n));
    CREATE TABLE IF NOT EXISTS book_character_refs (character_id INTEGER NOT NULL, style TEXT NOT NULL, path TEXT NOT NULL, made_at TEXT NOT NULL, PRIMARY KEY (character_id, style));
    CREATE TABLE IF NOT EXISTS art_images (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, engine TEXT NOT NULL, ok INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS book_art_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES books(id), at TEXT NOT NULL, note TEXT NOT NULL); -- the owner's "Not right?" preferences for one book's pictures
  `)
  addColumn('book_art', 'meanwhile', 'TEXT') // JSON [{ids, text, reason}]: notes the comic could not draw, shown as a text strip; NULL on older comics
  addColumn('book_panels', 'loc', 'TEXT') // where in the book a panel happens ("Loc 850-863 · 20-21%"), from the note's label; NULL when unknown
  addColumn('book_panels', 'place', 'TEXT') // where the panel is set (same string for beats in one place); NULL on older panels
  addColumn('book_character_refs', 'v', 'INTEGER NOT NULL DEFAULT 1') // 2 = neutral-expression portrait; older ones are redrawn once; 3 = still shown on the People tab, but a comic draws a new one first
  addColumn('book_characters', 'look_chapter', 'INTEGER') // how far he had read when the stored look was found: it is not used, and a portrait of it not shown, before that
  addColumn('book_character_refs', 'chapter', 'INTEGER') // his place when it was drawn (0 = his own look, 1e9 = book finished): hidden again if his place moves back; NULL = not known
  // Every page he states for a paper book, credited to the London day the reading belongs to (see setPlace). Pages per day come from these.
  const freshMarks = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'page_marks'").get()
  db.exec(`CREATE TABLE IF NOT EXISTS page_marks (id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL, page INTEGER NOT NULL, at TEXT NOT NULL, day TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS page_marks_book ON page_marks(book_id, day);`)
  // Once, when the table is new: each book's current page is its first mark, so the first morning answer already has pages to count.
  if (freshMarks) db.exec("INSERT INTO page_marks (book_id, page, at, day) SELECT id, pos_page, pos_at, substr(pos_at, 1, 10) FROM books WHERE pos_page IS NOT NULL AND pos_at IS NOT NULL")
  addColumn('books', 'art_style', 'TEXT')
  addColumn('books', 'pages_per_hour', 'REAL') // his reading speed for this book, blended from timed sessions (src/readingDays.ts); null = never timed
  // How he reads it: 'audio' | 'paper' | 'kindle'. Guessed once from how the book arrived when the column first appears; Robin changes it on the book page.
  addColumn('books', 'cover', 'TEXT')           // path under the hub folder of the saved JPEG; null = no cover yet (see src/covers.ts)
  addColumn('books', 'cover_tried', 'TEXT')     // ISO time of the last cover attempt; a miss is not retried for a day
  const hadFormat = (db.prepare('PRAGMA table_info(books)').all() as { name: string }[]).some((c) => c.name === 'format')
  addColumn('books', 'format', 'TEXT')
  if (!hadFormat) db.exec("UPDATE books SET format = CASE WHEN source = 'audible' THEN 'audio' WHEN source = 'kindle' THEN 'kindle' WHEN pos_source = 'photo' THEN 'paper' END WHERE format IS NULL")
  // 1/0 = what the last Audible / Kindle sync said about finished, so a stale flag is not new. Books synced before these columns take
  // today's status once (read = 1), so the first sync after he pauses a finished book cannot undo it; NULL = that source never saw the book.
  const hadFinished = (db.prepare('PRAGMA table_info(books)').all() as { name: string }[]).some((c) => c.name === 'sync_finished_audible')
  addColumn('books', 'sync_finished_audible', 'INTEGER')
  addColumn('books', 'sync_finished_kindle', 'INTEGER')
  if (!hadFinished) db.exec("UPDATE books SET sync_finished_audible = CASE WHEN asin IS NOT NULL THEN status = 'read' END, sync_finished_kindle = CASE WHEN format = 'kindle' THEN status = 'read' END")
  // Game ledger (src/game/ledger.ts): every row says which stat it grew, how much gold it paid, and whether the app has shown it.
  addColumn('xp_events', 'stat', 'TEXT')
  addColumn('xp_events', 'gold', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('xp_events', 'mult', 'REAL NOT NULL DEFAULT 1')
  addColumn('xp_events', 'combo', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('xp_events', 'seen', 'INTEGER NOT NULL DEFAULT 1') // rows from before the game count as seen
  addColumn('xp_events', 'meta', 'TEXT')                       // JSON: levelUp / rankUp / achievement / record
  for (const [p, s] of [['meal', 'VIT'], ['metric', 'VIT'], ['task', 'FOCUS'], ['block', 'FOCUS'], ['daily', 'SPIRIT'], ['habit', 'SPIRIT']]) {
    db.prepare(`UPDATE xp_events SET stat = ? WHERE stat IS NULL AND (reason = ? OR reason LIKE ? OR reason = ? OR reason LIKE ?)`).run(s, p, `${p}:%`, `undo:${p}`, `undo:${p}:%`)
  }
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('game_start', ?)").run(new Date().toISOString()) // new game rules pay from here forward
  // Game shop (src/game/shop.ts): treats he sets, and each claim. Gold is the sum of xp_events.gold, so a claim is a negative-gold row there too.
  db.exec(`CREATE TABLE IF NOT EXISTS treats (id INTEGER PRIMARY KEY, title TEXT NOT NULL, price INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS treat_claims (id INTEGER PRIMARY KEY, treat_id INTEGER NOT NULL, price INTEGER NOT NULL, at TEXT NOT NULL);`)
  // Lily's quests (src/game/quests.ts): offered each morning, picked or skipped at no cost, paid when the server sees the goal met.
  db.exec(`CREATE TABLE IF NOT EXISTS quests (id INTEGER PRIMARY KEY, day TEXT NOT NULL, slot INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, stat TEXT NOT NULL, xp INTEGER NOT NULL, gold INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'offered', weekly INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL); -- status offered|picked|done|skipped|expired`)
  // Level and season-end pictures (src/game/memories.ts). n = level number, or season*10+panel.
  db.exec(`CREATE TABLE IF NOT EXISTS game_memories (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, n INTEGER NOT NULL, scene TEXT NOT NULL, status TEXT NOT NULL, path TEXT, at TEXT NOT NULL, UNIQUE(kind, n)); -- kind level|season; status waiting|drawing|ready|skipped|failed|nolook`)
  // Awards for meals, habits and metrics are keyed by their log row (`meal:log:<id>`). Logs up to this id are older than that and keep the
  // newest-that-day reversal rule. Written once, when the setting is first missing.
  db.exec("INSERT OR IGNORE INTO settings (key, value) SELECT 'log_keys_from', CAST(COALESCE(MAX(id), 0) AS TEXT) FROM logs")
  // Task XP is keyed by task since 2026-11-01. Older awards share the task's done_at; steps finished with a parent share it too, and the parent has the lowest id.
  db.exec(`UPDATE xp_events SET reason = 'task:' || (SELECT MIN(id) FROM tasks WHERE done_at = xp_events.at)
    WHERE reason = 'task' AND EXISTS (SELECT 1 FROM tasks WHERE done_at = xp_events.at)`)
  // Russian (src/russian.ts): one deck, one review log, fed by the app, the bot, Jarvis and the watch.
  db.exec(`CREATE TABLE IF NOT EXISTS ru_cards (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, key TEXT NOT NULL UNIQUE, pos INTEGER NOT NULL, en TEXT NOT NULL, ru TEXT NOT NULL, say TEXT NOT NULL, note TEXT, source TEXT NOT NULL, fsrs TEXT, due_at TEXT, introduced_day TEXT, touched_at TEXT, suspended INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL); -- kind letter|phrase|word|object; ru has U+0301 stress marks; say = the exact text sent to the voice; fsrs = ts-fsrs card JSON, null until the first graded test
  CREATE INDEX IF NOT EXISTS ru_cards_due ON ru_cards(due_at);
  CREATE TABLE IF NOT EXISTS ru_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, card_id INTEGER NOT NULL REFERENCES ru_cards(id), at TEXT NOT NULL, day TEXT NOT NULL, grade TEXT NOT NULL, surface TEXT NOT NULL, first INTEGER NOT NULL, retry INTEGER NOT NULL DEFAULT 0, heard TEXT, due_before TEXT, due_after TEXT, log TEXT); -- grade good|again; surface app|bot|jarvis|watch; retry 1 = a second answer the same London day (practice, schedule unchanged)
  CREATE INDEX IF NOT EXISTS ru_reviews_day ON ru_reviews(day);`)
  // Memory stories (src/russianStories.ts): an English sound-alike, a short odd story and one picture per card. All empty until written.
  addColumn('ru_cards', 'mem_keyword', 'TEXT')
  addColumn('ru_cards', 'mem_story', 'TEXT')
  addColumn('ru_cards', 'mem_prompt', 'TEXT')    // the scene given to the picture engine
  addColumn('ru_cards', 'mem_pic', 'TEXT')       // a file NAME (12-3.jpg) inside the pictures folder, never a path: a DB copy cannot point at live files
  addColumn('ru_cards', 'mem_ver', 'INTEGER NOT NULL DEFAULT 0') // +1 per story written; part of the picture file name
  addColumn('ru_cards', 'mem_word', 'TEXT')      // the Russian word the story is about (ruWordKey form); a picture is shared by every card with the same word
  addColumn('ru_cards', 'mem_first_at', 'TEXT')  // when the card first got a story: later reviews count as "with a story" in the report
  addColumn('ru_cards', 'mem_meaning', 'TEXT')   // one plain scene that shows the card's meaning (a letter: its example word drawn in the letter's shape)
  addColumn('ru_cards', 'mem_pic_kind', 'TEXT')  // 'meaning' = mem_pic was drawn from mem_meaning; null = an old story picture, never shown
  addColumn('ru_cards', 'mem_pic_ok', 'INTEGER') // set by the AI check (russianStories.ts): 1 = shows the meaning, and only then shown; 0 = failed twice; NULL = not judged yet
  addColumn('ru_cards', 'mem_pic_fails', 'INTEGER') // 1 = one picture already failed the check, so the next fail is final
  addColumn('ru_cards', 'sounds', 'TEXT')        // "Learn languages": the sound line written with a made card; null = Russian spelling rules (soundsOf)
  addColumn('ru_cards', 'later_until', 'TEXT')   // "Too hard": ISO time the card stays out of every queue until; null = not parked
  db.exec(`CREATE TABLE IF NOT EXISTS ru_story_rejects (id INTEGER PRIMARY KEY AUTOINCREMENT, card_id INTEGER NOT NULL REFERENCES ru_cards(id), at TEXT NOT NULL, keyword TEXT NOT NULL, story TEXT NOT NULL, prompt TEXT NOT NULL, pic TEXT); -- one row per story the owner turned down`)
  db.exec('CREATE TABLE IF NOT EXISTS learn_shelf (lang TEXT PRIMARY KEY, at TEXT NOT NULL, json TEXT NOT NULL)') // a put-away language and its progress (src/learnShelf.ts)
  // 3D-print design jobs (src/partJobs.ts). The folder data/part-jobs/<id>/ holds the work; this row holds the state. status thinking|question|picturing|choose|working|design|finishing|done|failed|stopped|laptop.
  db.exec(`CREATE TABLE IF NOT EXISTS part_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, updated_at TEXT NOT NULL, title TEXT NOT NULL DEFAULT 'design', words TEXT NOT NULL, photo TEXT, status TEXT NOT NULL, resume_status TEXT, say TEXT NOT NULL DEFAULT '', questions TEXT NOT NULL DEFAULT '[]', answers TEXT NOT NULL DEFAULT '[]', change_text TEXT, picture TEXT, files TEXT NOT NULL DEFAULT '[]', problem TEXT, next_step TEXT, waiting TEXT, repaired INTEGER NOT NULL DEFAULT 0, pictures INTEGER NOT NULL DEFAULT 0, session TEXT, dir TEXT NOT NULL DEFAULT '', approved INTEGER NOT NULL DEFAULT 0, asking INTEGER NOT NULL DEFAULT 0, fails TEXT NOT NULL DEFAULT '[]')`)
  addColumn('part_jobs', 'asking', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('part_jobs', 'fails', "TEXT NOT NULL DEFAULT '[]'")
  addColumn('part_jobs', 'rev', 'INTEGER NOT NULL DEFAULT 0') // +1 on every write: the screen keeps the higher one
  addColumn('part_jobs', 'status_at', "TEXT NOT NULL DEFAULT ''") // when the status last changed
  addColumn('part_jobs', 'talk', "TEXT NOT NULL DEFAULT '[]'") // the "Talk it through" messages, newest 40
  addColumn('part_jobs', 'agreed', 'TEXT') // what the talk settled, until "Use this"
  addColumn('part_jobs', 'saved_as', "TEXT NOT NULL DEFAULT '[]'") // the copies this job put in the designs folder
  // He calls you back (src/partJobs.ts): the waiting call, its phone words, when the desk took it, his last answer, and a print file not saved yet.
  for (const c of ['call_at', 'call_text', 'call_taken_at', 'answered_at', 'unsaved_since']) addColumn('part_jobs', c, 'TEXT')
  return db
}
