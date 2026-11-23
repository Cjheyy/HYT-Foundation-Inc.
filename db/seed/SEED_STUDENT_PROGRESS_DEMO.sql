-- ===========================================================================
-- SEED STUDENT PROGRESS DEMO
-- ===========================================================================
--
-- WHY
--   The mentor dashboard has three tiles that are only interesting with real
--   numbers under them: Ongoing, Completed and Behind schedule. A freshly
--   created student renders 0.00 h against a 486 h target, so every tile reads
--   the same and nothing can be demonstrated.
--
--   This script gives three named students a believable history: approved
--   attendance days with a clock-in, a clock-out, a site and a distance, plus
--   one daily report per day with the three filing slots filled. Each student
--   is then pinned to a percentage of their own required hours:
--
--     sijeymabbayad.dreamacademy@gmail.com        100%  -> Completed
--     valencia.charleskirby.aviless@gmail.com      50%  -> Ongoing
--     nambio.johsua.agustin@gmail.com              20%  -> Behind schedule
--
-- HOW THE PERCENTAGE IS HIT
--   The target is `required_hours * percentage`, rounded to 2 dp. Whatever the
--   student has already earned from real approved days is subtracted, and the
--   remainder is filled with 8-hour days walking backwards from yesterday,
--   skipping weekends and any date that already has a row. The final day takes
--   the leftover hours, so the total lands on the target exactly rather than
--   near it.
--
--   `users.rendered_hours` is then written to that same total, so the mentor
--   dashboard, the student's progress bar and the attendance rows agree.
--
-- PHOTOS
--   A photo path is a per-user storage path, and the bucket's policy only lets
--   a user sign files inside their own folder. Seeding a made-up path would
--   therefore render "Unavailable" for the student. So each student's demo rows
--   reuse the most recent photo that student already has (if any). A student
--   with no real clock-in yet gets no photo, and the row honestly says
--   "No photo" until they clock in once for real.
--
-- SAFETY
--   Only rows flagged `is_demo = true` are ever deleted, and only for these
--   three addresses. Real attendance and real reports are never touched. The
--   script is idempotent: run it twice and the second run rebuilds the same
--   demo rows instead of doubling them.
--
--   `application_status` is set to APPROVED, because a student whose
--   application is still pending cannot clock in at all and would show as
--   "Pending" to their mentor forever.
-- ===========================================================================

DO $$
DECLARE
  v_student   RECORD;
  v_id        UUID;
  v_required  NUMERIC;
  v_target    NUMERIC;
  v_existing  NUMERIC;
  v_remaining NUMERIC;
  v_generated NUMERIC;
  v_hours     NUMERIC;
  v_date      DATE;
  v_day       INT;
  v_site      TEXT;
  v_lat       NUMERIC;
  v_lng       NUMERIC;
  v_photo_in  TEXT;
  v_photo_out TEXT;
  v_report    TEXT;
  v_status    TEXT;
  v_entries   JSONB;
  v_mentor    UUID;
  v_posting   UUID;
BEGIN
  FOR v_student IN
    SELECT * FROM (VALUES
      ('sijeymabbayad.dreamacademy@gmail.com',      1.00),
      ('valencia.charleskirby.aviless@gmail.com',   0.50),
      ('nambio.johsua.agustin@gmail.com',           0.20)
    ) AS t(email, pct)
  LOOP
    v_id := NULL;
    SELECT id, COALESCE(required_hours, 0)
      INTO v_id, v_required
      FROM public.users
     WHERE lower(email) = lower(v_student.email)
     LIMIT 1;

    IF v_id IS NULL THEN
      RAISE NOTICE 'skipped %: no such account', v_student.email;
      CONTINUE;
    END IF;

    -- A student with no target has nothing to be a percentage of.
    IF v_required IS NULL OR v_required <= 0 THEN
      v_required := 486;
      UPDATE public.users SET required_hours = v_required WHERE id = v_id;
    END IF;

    v_target := round(v_required * v_student.pct, 2);

    -- Rebuild from scratch: demo rows only.
    DELETE FROM public.attendance_logs WHERE user_id = v_id AND is_demo;
    DELETE FROM public.daily_reports  WHERE user_id = v_id AND is_demo;

    -- Hours the student already earned outside the demo.
    SELECT COALESCE(SUM(rendered_hours), 0)
      INTO v_existing
      FROM public.attendance_logs
     WHERE user_id = v_id
       AND upper(status) = 'APPROVED'
       AND NOT is_demo;

    v_remaining := GREATEST(0, v_target - v_existing);
    v_generated := 0;

    -- Reuse a photo this student already owns, so the thumbnails resolve.
    SELECT photo_in_path INTO v_photo_in
      FROM public.attendance_logs
     WHERE user_id = v_id AND photo_in_path IS NOT NULL
     ORDER BY date DESC LIMIT 1;
    SELECT photo_out_path INTO v_photo_out
      FROM public.attendance_logs
     WHERE user_id = v_id AND photo_out_path IS NOT NULL
     ORDER BY date DESC LIMIT 1;

    v_date := ((now() AT TIME ZONE 'Asia/Manila')::date - 1);
    v_day := 0;

    WHILE v_remaining > 0.004 AND v_day < 400 LOOP
      -- Weekends are not rendered days.
      IF EXTRACT(ISODOW FROM v_date) IN (6, 7) THEN
        v_date := v_date - 1;
        CONTINUE;
      END IF;

      -- Never fight an existing row for the same day.
      IF EXISTS (SELECT 1 FROM public.attendance_logs WHERE user_id = v_id AND date = v_date) THEN
        v_date := v_date - 1;
        CONTINUE;
      END IF;

      v_hours := LEAST(8, v_remaining);

      -- Alternate the two offices so the Location column is not one value.
      IF v_day % 2 = 0 THEN
        v_site := 'HYT Building';
        v_lat  := 14.642625282062204;
        v_lng  := 121.02453106633574;
      ELSE
        v_site := 'Atlanta San Juan Building';
        v_lat  := 14.604736146553744;
        v_lng  := 121.05314663304407;
      END IF;

      INSERT INTO public.attendance_logs (
        user_id, date, time_in, time_out, rendered_hours, duration_seconds,
        status, location_name, latitude, longitude, accuracy_meters, location_source,
        photo_in_path, photo_out_path, is_demo, created_at, updated_at
      ) VALUES (
        v_id,
        v_date,
        ((v_date + TIME '09:00') AT TIME ZONE 'Asia/Manila'),
        ((v_date + TIME '09:00') AT TIME ZONE 'Asia/Manila') + (v_hours * INTERVAL '1 hour'),
        v_hours,
        round(v_hours * 3600)::INT,
        'APPROVED',
        v_site,
        v_lat,
        v_lng,
        9,
        'seed',
        v_photo_in,
        v_photo_out,
        TRUE,
        now(),
        now()
      );

      -- One report for the day, with all three filing slots filled. The last
      -- two days stay pending so the mentor has something to review.
      v_report := CASE v_day % 4
        WHEN 0 THEN 'Prepared and filed the day''s document set, then checked the tracker for missing entries.'
        WHEN 1 THEN 'Processed incoming records and updated the shared log; coordinated with the unit lead on priorities.'
        WHEN 2 THEN 'Drafted the week''s summary and reconciled it against the attendance sheet.'
        ELSE 'Assisted the team with back-office tasks and reviewed pending items before end of shift.'
      END;

      v_entries := jsonb_build_object(
        '11:00', jsonb_build_object(
          'accomplished', v_report,
          'inProgress', 'Working through the assigned queue.',
          'pending', 'Awaiting a reply from the unit lead.'
        ),
        '15:00', jsonb_build_object(
          'accomplished', 'Continued the morning''s task and closed two open items.',
          'inProgress', 'Halfway through the remaining list.',
          'pending', 'One item blocked on missing details.'
        ),
        '17:00', jsonb_build_object(
          'accomplished', v_report,
          'inProgress', 'Nothing carried over.',
          'pending', 'None for today.'
        )
      );

      -- The last two days stay pending so the mentor has something to review -
      -- EXCEPT for a fully completed account. A 100% OJT with two reports the
      -- mentor never signed off is a contradiction: the dashboard says
      -- "Completed" while the review queue says otherwise. So a 100% student
      -- gets every report approved.
      v_status := CASE
        WHEN v_student.pct >= 1 THEN 'APPROVED'
        WHEN v_day < 2 THEN 'PENDING'
        ELSE 'APPROVED'
      END;

      -- A `WHERE NOT EXISTS` rather than `ON CONFLICT`: it depends only on the
      -- day being unique, not on the name of the constraint that enforces it.
      INSERT INTO public.daily_reports (
        user_id, report_date, accomplishments, status, slot_entries,
        is_demo, created_at, updated_at
      )
      SELECT v_id, v_date, v_report, v_status, v_entries, TRUE, now(), now()
       WHERE NOT EXISTS (
         SELECT 1 FROM public.daily_reports
          WHERE user_id = v_id AND report_date = v_date
       );

      v_generated := v_generated + v_hours;
      v_remaining := v_remaining - v_hours;
      v_day := v_day + 1;
      v_date := v_date - 1;
    END LOOP;

    -- The account has to be approved or it cannot clock in and its stage reads
    -- "Pending" to the mentor no matter how many hours are behind it.
    UPDATE public.users
       SET application_status = 'APPROVED',
           is_active = TRUE,
           rendered_hours = round(v_existing + v_generated, 2),
           updated_at = now()
     WHERE id = v_id;

    -- Without a mentor the student is invisible on every mentor screen.
    SELECT mentor_id INTO v_mentor FROM public.users WHERE id = v_id;
    IF v_mentor IS NULL THEN
      SELECT id INTO v_mentor FROM public.users
       WHERE upper(role) = 'MENTOR' ORDER BY created_at LIMIT 1;
      IF v_mentor IS NOT NULL THEN
        UPDATE public.users SET mentor_id = v_mentor WHERE id = v_id;
      END IF;
    END IF;

    -- An approved application to a real OJT posting.
    --
    -- The clock-in gate (`hasApprovedPlacement`) and the dashboard's posting
    -- card both read this row, so an account with hours but no placement looks
    -- complete on paper and unplaced in the portal. Only inserted when the
    -- student has no OJT application at all, and skipped entirely when the
    -- database has no published posting to point at - a fabricated posting
    -- would be worse than no posting.
    IF NOT EXISTS (
      SELECT 1 FROM public.applications a
       WHERE a.user_id = v_id AND a.opportunity_id IS NOT NULL
    ) THEN
      v_posting := NULL;
      SELECT id INTO v_posting
        FROM public.opportunities
       WHERE upper(status) = 'PUBLISHED'
       ORDER BY created_at
       LIMIT 1;

      IF v_posting IS NOT NULL THEN
        INSERT INTO public.applications (
          user_id, opportunity_id, type, status, applied_at, reviewed_at
        ) VALUES (
          v_id, v_posting, 'opportunity', 'Approved', now(), now()
        );
      END IF;
    END IF;

    RAISE NOTICE '% -> % h of % h (% %), % demo days',
      v_student.email, v_existing + v_generated, v_required,
      round(v_student.pct * 100), '%', v_day;
  END LOOP;
END $$;
