-- =============================================================================
-- A.X.O.N. Improviso: Clone "CSTU Band" -> "AXON Demo Band" for Public Testing
-- Safe / Idempotent: skips cleanly if "AXON Demo Band" or AXON-DEMO01 exists.
-- Note: Run this AFTER migrating media files to AWS S3 so the demo band gets
--       S3 URLs & MP3 stems automatically.
-- =============================================================================

DO $$
DECLARE
  v_src_band_id uuid;
  v_src_created_by uuid;
  v_demo_band_id uuid;
  v_creator_instrument text := 'อื่น ๆ (Extra)';
  v_song_rec RECORD;
  v_new_song_id uuid;
  v_sess_rec RECORD;
  v_new_sess_id uuid;
  v_mapped_song_id uuid;
  v_songs_cloned integer := 0;
  v_sessions_cloned integer := 0;
  v_highlights_cloned integer := 0;
BEGIN
  -- 1. Check if AXON Demo Band already exists
  SELECT id INTO v_demo_band_id
  FROM public.bands
  WHERE invite_code = 'AXON-DEMO01'
     OR LOWER(TRIM(name)) = LOWER('AXON Demo Band')
  LIMIT 1;

  IF v_demo_band_id IS NOT NULL THEN
    RAISE NOTICE 'AXON Demo Band already exists (id: %). Skipping clone.', v_demo_band_id;
    RETURN;
  END IF;

  -- 2. Locate source band: CSTU Band
  SELECT id, created_by INTO v_src_band_id, v_src_created_by
  FROM public.bands
  WHERE LOWER(TRIM(name)) = LOWER('CSTU Band')
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_src_band_id IS NULL THEN
    SELECT id, created_by INTO v_src_band_id, v_src_created_by
    FROM public.bands
    WHERE name ILIKE '%CSTU Band%'
    ORDER BY created_at ASC
    LIMIT 1;
  END IF;

  IF v_src_band_id IS NULL THEN
    RAISE EXCEPTION 'Source band "CSTU Band" not found in public.bands';
  END IF;

  -- 3. Create AXON Demo Band
  INSERT INTO public.bands (name, invite_code, created_by)
  VALUES ('AXON Demo Band', 'AXON-DEMO01', v_src_created_by)
  RETURNING id INTO v_demo_band_id;

  -- 4. Add original band creator as Band Manager in AXON Demo Band (optional)
  IF v_src_created_by IS NOT NULL THEN
    SELECT COALESCE(
      NULLIF(TRIM(bm.instrument), ''),
      NULLIF(TRIM(p.instrument), ''),
      'อื่น ๆ (Extra)'
    )
    INTO v_creator_instrument
    FROM public.profiles p
    LEFT JOIN public.band_members bm
      ON bm.band_id = v_src_band_id AND bm.user_id = p.id
    WHERE p.id = v_src_created_by
    LIMIT 1;

    INSERT INTO public.band_members (band_id, user_id, role, instrument)
    VALUES (
      v_demo_band_id,
      v_src_created_by,
      'manager',
      COALESCE(v_creator_instrument, 'อื่น ๆ (Extra)')
    )
    ON CONFLICT (band_id, user_id) DO NOTHING;
  END IF;

  -- Temp mapping tables for foreign keys
  CREATE TEMP TABLE _demo_song_map (
    old_id uuid PRIMARY KEY,
    new_id uuid NOT NULL
  ) ON COMMIT DROP;

  CREATE TEMP TABLE _demo_session_map (
    old_id uuid PRIMARY KEY,
    new_id uuid NOT NULL
  ) ON COMMIT DROP;

  -- 5. Clone all songs from CSTU Band -> AXON Demo Band
  FOR v_song_rec IN
    SELECT *
    FROM public.songs
    WHERE band_id = v_src_band_id
    ORDER BY created_at ASC
  LOOP
    INSERT INTO public.songs (
      band_id,
      title,
      artist,
      bpm,
      key_root,
      key_signature,
      duration,
      reference_audio_url,
      original_filename,
      reference_status,
      created_by,
      created_at,
      updated_at,
      stems
    )
    VALUES (
      v_demo_band_id,
      v_song_rec.title,
      v_song_rec.artist,
      v_song_rec.bpm,
      v_song_rec.key_root,
      v_song_rec.key_signature,
      v_song_rec.duration,
      v_song_rec.reference_audio_url,
      v_song_rec.original_filename,
      v_song_rec.reference_status,
      v_song_rec.created_by,
      v_song_rec.created_at,
      now(),
      v_song_rec.stems
    )
    RETURNING id INTO v_new_song_id;

    INSERT INTO _demo_song_map (old_id, new_id)
    VALUES (v_song_rec.id, v_new_song_id);

    v_songs_cloned := v_songs_cloned + 1;
  END LOOP;

  -- 6. Clone all practice_sessions from CSTU Band -> AXON Demo Band
  FOR v_sess_rec IN
    SELECT *
    FROM public.practice_sessions
    WHERE band_id = v_src_band_id
    ORDER BY created_at ASC
  LOOP
    v_mapped_song_id := NULL;
    IF v_sess_rec.song_id IS NOT NULL THEN
      SELECT new_id INTO v_mapped_song_id
      FROM _demo_song_map
      WHERE old_id = v_sess_rec.song_id;
    END IF;

    INSERT INTO public.practice_sessions (
      band_id,
      song_id,
      user_id,
      session_title,
      title,
      accuracy,
      accuracy_score,
      tempo_deviation_score,
      bpm,
      bpm_stability,
      key_signature,
      media_url,
      media_type,
      duration_seconds,
      practice_duration,
      warping_path_json,
      flagged_errors_count,
      manager_note,
      status,
      session_scope,
      is_band_rehearsal,
      created_at,
      session_type
    )
    VALUES (
      v_demo_band_id,
      v_mapped_song_id,
      v_sess_rec.user_id,
      v_sess_rec.session_title,
      v_sess_rec.title,
      v_sess_rec.accuracy,
      v_sess_rec.accuracy_score,
      v_sess_rec.tempo_deviation_score,
      v_sess_rec.bpm,
      v_sess_rec.bpm_stability,
      v_sess_rec.key_signature,
      v_sess_rec.media_url,
      v_sess_rec.media_type,
      v_sess_rec.duration_seconds,
      v_sess_rec.practice_duration,
      v_sess_rec.warping_path_json,
      v_sess_rec.flagged_errors_count,
      v_sess_rec.manager_note,
      v_sess_rec.status,
      v_sess_rec.session_scope,
      v_sess_rec.is_band_rehearsal,
      v_sess_rec.created_at,
      v_sess_rec.session_type
    )
    RETURNING id INTO v_new_sess_id;

    INSERT INTO _demo_session_map (old_id, new_id)
    VALUES (v_sess_rec.id, v_new_sess_id);

    v_sessions_cloned := v_sessions_cloned + 1;
  END LOOP;

  -- 7. Clone all smart_highlights for cloned sessions
  INSERT INTO public.smart_highlights (
    session_id,
    timestamp_str,
    time_seconds,
    error_type,
    description,
    created_at
  )
  SELECT
    m.new_id,
    sh.timestamp_str,
    sh.time_seconds,
    sh.error_type,
    sh.description,
    sh.created_at
  FROM public.smart_highlights sh
  JOIN _demo_session_map m ON m.old_id = sh.session_id;

  GET DIAGNOSTICS v_highlights_cloned = ROW_COUNT;

  -- 8. Post a welcome announcement if creator has a profile row
  IF v_src_created_by IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_src_created_by
  ) THEN
    INSERT INTO public.band_announcements (band_id, author_id, message)
    VALUES (
      v_demo_band_id,
      v_src_created_by,
      'ยินดีต้อนรับสู่ AXON Demo Band! สามารถทดลองฟังแยก 7 แทร็กในคลังเพลง เข้าห้องซ้อม และดูผลวิเคราะห์ Smart Highlights ได้เลย (รหัสเข้าวง: AXON-DEMO01)'
    );
  END IF;

  RAISE NOTICE 'Cloned CSTU Band -> AXON Demo Band (id: %, invite_code: AXON-DEMO01) | songs: %, sessions: %, highlights: %',
    v_demo_band_id, v_songs_cloned, v_sessions_cloned, v_highlights_cloned;
END $$;
