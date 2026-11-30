use super::*;

fn fixture() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE SCHEMA core; CREATE SCHEMA raw;
      CREATE TABLE core.dim_team(team_id BIGINT, display_name VARCHAR);
      INSERT INTO core.dim_team VALUES (1,'First Team'),(2,'Second Team'),(3,'Third Team');
      CREATE TABLE core.dim_team_version(team_id BIGINT, full_name VARCHAR, valid_from INT, valid_to INT);
      CREATE TABLE core.dim_person(person_id BIGINT, display_name VARCHAR, from_year INTEGER, to_year INTEGER);
      INSERT INTO core.dim_person VALUES (10,'A drafted player',2021,2026),(20,'A traded player',2021,2026),(30,'An unresolved player',2021,2026);
      CREATE TABLE core.fact_transaction(transaction_id VARCHAR, source VARCHAR, league VARCHAR, season_end_year INT, transaction_date DATE, kind VARCHAR, description VARCHAR);
      INSERT INTO core.fact_transaction VALUES ('NBA_multi','nba_player_movement','NBA',2027,'2026-09-01','trade','Three-team trade'),('old-ambiguous','archive','NBA',2023,'2022-09-01','trade','Some consideration'),('sign-10','archive','NBA',2027,'2026-09-01','signed','Drafted player signs');
      INSERT INTO core.fact_transaction SELECT 'unknown-'||n,'archive','NBA',2027,DATE '2026-09-01','trade','Unresolved transaction' FROM range(45) r(n);
      CREATE TABLE core.bridge_transaction_party(transaction_id VARCHAR, position INT, role VARCHAR, person_id BIGINT, team_id BIGINT, coach_key VARCHAR, label VARCHAR);
      INSERT INTO core.bridge_transaction_party VALUES ('NBA_multi',0,'player',20,2,NULL,'B'),('NBA_multi',1,'player',30,3,NULL,'C'),('NBA_multi',2,'team',NULL,1,NULL,'First Team'),('NBA_multi',3,'from_team',NULL,1,NULL,'First Team'),('sign-10',0,'player',10,2,NULL,'A');
      CREATE TABLE raw.nba_player_movement(group_sort VARCHAR, description VARCHAR, team_id BIGINT, player_id BIGINT, source_file VARCHAR, transaction_date DATE);
      INSERT INTO raw.nba_player_movement VALUES
         ('multi','Second Team received A traded player from First Team.',2,20,'source.json','2026-09-01'),
         ('multi','Third Team received draft consideration from Second Team.',3,0,'source.json','2026-09-01'),
         ('multi','Third Team received draft consideration from Second Team.',3,0,'source.json','2026-09-01'),
         ('multi','First Team received cash considerations from Third Team.',1,0,'source.json','2026-09-01');
      CREATE TABLE raw.nba_roster_capture(team_id BIGINT, person_id BIGINT, player_name VARCHAR, source_date DATE, source_url VARCHAR, sha256 VARCHAR);
      CREATE TABLE raw.nba_roster_publication(source_url VARCHAR, sha256 VARCHAR, available_at TIMESTAMPTZ);
      CREATE TABLE core.fact_roster_spell(person_id BIGINT, team_id BIGINT, spell_no INT, start_date DATE, end_date DATE, first_game DATE,last_game DATE);
      INSERT INTO core.fact_roster_spell VALUES
         (10,2,1,'2026-10-01','2027-04-30','2026-10-01','2027-04-30'),
         (20,1,1,'2025-10-01','2026-04-30','2025-10-01','2026-04-30'),
         (20,2,2,'2026-10-01','2027-04-30','2026-10-01','2027-04-30'),
         (30,2,1,'2026-10-01','2027-04-30','2026-10-01','2027-04-30');
      CREATE TABLE core.fact_draft_pick(draft_year INT,person_id BIGINT,team_id BIGINT);
      INSERT INTO core.fact_draft_pick VALUES (2026,10,2),(2026,30,1);
      CREATE TABLE core.fact_player_salary(season_end_year INT,person_id BIGINT,team_id BIGINT,salary_usd BIGINT,source VARCHAR,sources_agreeing INT);
      INSERT INTO core.fact_player_salary VALUES (2027,20,2,100,'fixture',1),(2027,20,1,200,'fixture',1),(2027,30,2,350,'fixture',1);
    ").unwrap();
    db
}

#[test]
fn compound_transactions_use_event_grain_and_stable_pages() {
    let db = fixture();
    let result = run(&db,json!({"view":"transaction-finder","kind":"trade","league":"NBA","teamId":"1","personId":"30","fromDate":"2026-09-01","toDate":"2026-09-01"})).unwrap();
    assert_eq!(result["rows"].as_array().unwrap().len(), 1);
    assert_eq!(result["rows"][0]["transaction_id"], "NBA_multi");
    let first = run(&db, json!({"view":"transaction-finder","kind":"trade"})).unwrap();
    let next = run(
        &db,
        json!({"view":"transaction-finder","kind":"trade","offset":40}),
    )
    .unwrap();
    assert_eq!(first["rows"].as_array().unwrap().len(), 40);
    assert!(
        first["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["party_count"] == 0)
    );
    assert!(next["rows"].as_array().unwrap().iter().all(|row| {
        !first["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|other| other["transaction_id"] == row["transaction_id"])
    }));
    for filters in [
        json!({"view":"transaction-finder","fromDate":"2026-09-02","toDate":"2026-09-01"}),
        json!({"view":"transaction-finder","kind":"invented"}),
    ] {
        assert!(run(&db, filters).is_err());
    }
}

#[test]
fn trade_assets_preserve_directions_and_unknowns_and_deduplicate_rows() {
    let db = fixture();
    let result = run(
        &db,
        json!({"view":"trade-assets","transactionId":"NBA_multi"}),
    )
    .unwrap();
    assert_eq!(result["assets"].as_array().unwrap().len(), 3);
    assert!(
        result["assets"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["fromTeamId"] == "1"
                && row["toTeamId"] == "2"
                && row["assetType"] == "player")
    );
    let old = run(
        &db,
        json!({"view":"trade-assets","transactionId":"old-ambiguous"}),
    )
    .unwrap();
    assert!(old["assets"].as_array().unwrap().is_empty());
    let swap = json!({"transactionId":"NBA_multi","assetId":"known-swap","assetType":"swap","label":"Pick swap","fromTeamId":"2","toTeamId":"3","pickYear":2029,"pickRound":1,"source":"Fixture A"});
    let imported = run(
        &db,
        json!({"view":"trade-assets","transactionId":"NBA_multi","imports":{"tradeAssets":[swap]}}),
    )
    .unwrap();
    let movements = imported["assets"].as_array().unwrap();
    assert_eq!(movements.len(), 3);
    let verified_swap = movements
        .iter()
        .find(|asset| asset["assetType"] == "swap")
        .unwrap();
    assert_eq!(verified_swap["conditions"], Value::Null);
    assert_eq!(verified_swap["pickYear"], 2029);
    assert!(
        run(
            &db,
            json!({"view":"validate-import","imports":{"tradeAssets":[swap,swap]}})
        )
        .is_err()
    );
}

#[test]
fn acquisitions_respect_debut_and_do_not_treat_draft_rights_as_membership() {
    let db = fixture();
    let result = run(
        &db,
        json!({"view":"roster-acquisitions","teamId":"2","toDate":"2026-11-20"}),
    )
    .unwrap();
    let rows = result["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    let record = |person: &str| rows.iter().find(|row| row["person_id"] == person).unwrap();
    assert_eq!(record("10")["acquisition"], "drafted");
    assert_eq!(record("20")["acquisition"], "trade");
    assert_eq!(record("30")["acquisition"], Value::Null);
}

#[test]
fn payroll_keeps_salary_totals_separate_from_imported_cap_components() {
    let db = fixture();
    let first = run(
        &db,
        json!({"view":"payroll-explorer","teamId":"2","season":2027}),
    )
    .unwrap();
    assert_eq!(first["reportedTotal"], 450);
    assert_eq!(first["rows"][1]["reported_teams"], 2);
    assert_eq!(first["accountedTotal"], Value::Null);
    let complete = json!({"season":2027,"teamId":"2","asOf":"2026-11-01","source":"Fixture A","activeCharges":800,"capHolds":30,"deadMoney":20,"otherCharges":0,"exceptions":[]});
    let second = run(&db,json!({"view":"payroll-explorer","teamId":"2","season":2027,"toDate":"2026-11-02","imports":{"capSheets":[complete]}})).unwrap();
    assert_eq!(second["reportedTotal"], 450);
    assert_eq!(second["accountedTotal"], 850);
    let earlier = run(&db,json!({"view":"payroll-explorer","teamId":"2","season":2027,"toDate":"2026-10-30","imports":{"capSheets":[complete]}})).unwrap();
    assert_eq!(earlier["accountedTotal"], Value::Null);
}

#[test]
fn contract_options_and_free_agent_status_are_date_effective() {
    let db = fixture();
    let pending = json!({"id":"contract","personId":"20","personName":"Player A","teamId":"2","season":2027,"asOf":"2026-11-01","source":"Fixture A","obligation":390,"guarantee":0,"optionOwner":"player","optionState":"pending","deadline":"2026-11-20","status":"restricted","qualifyingOffer":400});
    let mut accepted = pending.clone();
    accepted["optionState"] = json!("exercised");
    accepted["asOf"] = json!("2026-11-20");
    let mut waived = pending.clone();
    waived["id"] = json!("waived");
    waived["personId"] = json!("10");
    waived["status"] = json!("waived");
    waived["optionOwner"] = Value::Null;
    waived["optionState"] = Value::Null;
    let first = run(&db,json!({"view":"contract-outlook","teamId":"2","toDate":"2026-11-15","imports":{"contractYears":[pending,accepted]},"excludedOptions":["contract:2027"]})).unwrap();
    assert_eq!(first["projections"][0]["imported_obligations"], 0);
    let later = run(&db,json!({"view":"contract-outlook","teamId":"2","toDate":"2026-11-25","imports":{"contractYears":[pending,accepted]},"excludedOptions":["contract:2027"]})).unwrap();
    assert_eq!(later["projections"][0]["imported_obligations"], 390);
    let agents = run(&db,json!({"view":"free-agent-tracker","teamId":"2","season":2027,"imports":{"contractYears":[pending,accepted,waived]}})).unwrap();
    let statuses = agents["rows"].as_array().unwrap();
    assert!(statuses.iter().any(|row| row["status"] == "waived"));
    assert!(
        statuses
            .iter()
            .any(|row| row["status"] == "restricted" && row["optionState"] == "exercised")
    );
    assert_eq!(agents["reported"][0]["person_id"], "30");
}

#[test]
fn scenario_validates_team_deltas_and_fails_only_checkable_rules() {
    let db = fixture();
    let mut scenario = json!({"date":"2026-11-27","ruleVersion":"nba-2023-cba-2026-27",
      "teams":[{"name":"A","apronSalary":240000000,"hardCap":"none","rosterCount":15},{"name":"B","apronSalary":150000000,"hardCap":"none","rosterCount":15},{"name":"C","apronSalary":140000000,"hardCap":"none","rosterCount":14,"exceptions":[{"name":"TPE","balance":10000000,"expires":"2026-11-21"}]}],
      "assets":[{"id":"player-1","kind":"player","label":"P1","from":"A","to":"B","amount":5000000,"incomingAmount":5000000,"outgoingApronCharge":5000000,"incomingApronCharge":5000000,"eligible":true,"standardSlot":true},
      {"id":"player-2","kind":"player","label":"P2","from":"B","to":"C","amount":3000000,"incomingAmount":3000000,"outgoingApronCharge":3000000,"incomingApronCharge":3000000,"eligible":false,"standardSlot":true,"nonSimultaneousException":"TPE"},
      {"id":"cash","kind":"cash","label":"Cash","from":"A","to":"C","amount":1000}]});
    let report = |scenario: &Value| run(&db, json!({"view":"trade-scenarios","scenario":scenario}));
    let outcome = report(&scenario).unwrap();
    let teams = outcome["scenario"]["teams"].as_array().unwrap();
    assert_eq!(
        teams
            .iter()
            .map(|row| row["apron_delta"].as_i64().unwrap())
            .sum::<i64>(),
        0
    );
    assert_eq!(teams[0]["checks"][2]["result"], "Fail");
    assert_eq!(teams[1]["checks"][3]["result"], "Fail");
    assert_eq!(teams[2]["checks"][5]["result"], "Fail");
    scenario["assets"][0]["incomingApronCharge"] = Value::Null;
    let incomplete = report(&scenario).unwrap();
    assert_eq!(
        incomplete["scenario"]["teams"][1]["projected_apron_salary"],
        Value::Null
    );
    scenario["assets"][1]["id"] = json!("player-1");
    assert!(report(&scenario).is_err());
}
