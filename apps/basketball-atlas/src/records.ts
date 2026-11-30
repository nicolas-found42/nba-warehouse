import { href } from "./api";

type Spec = { title:string; slug:string; columns:string[]; description?:string };

function describe(title:string,columns:string,description?:string):Spec {
  return { title, slug:title.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/-$/,""),columns:columns.split(" ").filter(Boolean),description };
}

export const records: Record<string,Spec> = {
  dim_season: describe("Season guide","season_year league_era season_start"),
  dim_game: describe("NBA & BAA fixtures","game_date season_year season_type game_label arena_name attendance"),
  fact_game: describe("NBA & BAA results","game_date season_year season_type away_score home_score arena_name"),
  fact_game_result: describe("Official NBA & BAA finals","game_id away_score home_score winner_team_id is_overtime"),
  bridge_game_team: describe("Designated home and away sides","game_id side team_id"),
  game_team_labels: describe("Names used at the time","season_team_name season_abbreviation side label_status"),
  fact_regular_standings: describe("NBA & BAA standings","season_year team_id wins losses games points_for points_against as_of_date"),
  game_all_leagues: describe("Games across leagues","game_date league season_year season_type attendance arena_name"),
  game_result_all_leagues: describe("Final scores across leagues","game_id away_score home_score winner_team_id is_overtime"),
  regular_standings_all_leagues: describe("Standings across leagues","league season_year team_id games wins losses points_for points_against"),
  fact_game_period_score: describe("Period-by-period scoring","game_id team_id period_number points"),
  game_overtime: describe("Overtime history","game_id last_period is_overtime reported_is_overtime"),
  fact_team_game_stats: describe("NBA & BAA team box scores","game_id team_id pts fgm fga fg3m fg3a reb ast tov"),
  fact_player_game_stats: describe("NBA & BAA player box scores","game_id person_id team_id num_minutes points reb assists steals blocks turnovers"),
  dim_arena: describe("Arenas","arena_name city state country","Look up venues by name or location."),
  dim_event_edition: describe("Special event editions","season_year competition competition_format"),
  bridge_event_fixture: describe("Special event fixtures","edition_key stage fixture_number game_id regulation_periods neutral_site"),
  event_period_format: describe("Special event rules","game_id stage regulation_mode regulation_seconds regulation_target overtime_mode overtime_target"),
  event_period_score: describe("Special event scoring","game_id team_id period_number points period_phase period_mode"),
  aba_game: describe("ABA fixtures","game_date season_year season_type arena_name attendance remarks"),
  aba_game_result: describe("Official ABA finals","game_id away_score home_score winner_team_id is_overtime"),
  aba_game_key: describe("Original ABA box-score references","game_id bref_game_key"),
  aba_regular_standings: describe("ABA standings","season_year team_id games wins losses points_for points_against"),
  aba_team_game_stats: describe("ABA team box scores","game_id team_id pts fgm fga reb ast tov box_source"),
  aba_player_game_stats: describe("ABA player box scores","game_id person_id team_id minutes_text pts reb ast box_source"),
  fact_play_event: describe("Play-by-play log","period clock_iso description reported_away_score reported_home_score"),
  fact_shot: describe("Recorded shot locations","period seconds_remaining shot_value made distance_feet source_zone_basic geometry_status"),
  fact_pbp_field_goal_attempt: describe("Additional play-by-play attempts","period seconds_remaining shot_value made source_action evidence_kind"),
  field_goal_attempt: describe("Shot attempts by source","period seconds_remaining shot_value made attempt_source geometry_status distance_feet"),
  bridge_shot_event: describe("Shots matched to plays","game_id action_number match_method shot_key"),
  bridge_shot_event_source_v20: describe("Archived shot matches","game_id action_number match_method shot_key"),
  shot_event_link: describe("Verified shot-to-play links","game_id action_number match_method shot_key"),
  shot_event_status: describe("Shot match explanations","game_id action_number match_status geometry_status"),
  dim_official: describe("Referee directory","first_name last_name jersey_num","See the games and crews associated with each referee."),
  fact_game_official: describe("Officiating assignments","game_id official_id jersey_num source"),
  fact_starting_lineup: describe("Starting lineups","game_id team_id person_id starting_position source"),
  fact_inactive_player: describe("Recorded inactive players","game_id team_id person_id jersey_num"),
  fact_rotation_stint: describe("Recorded rotation segments","game_id team_id person_id in_time_real out_time_real"),
  dim_person: describe("Player directory","display_name from_year to_year birth_date","Find a player’s career, teams, game logs and awards."),
  person_source_id: describe("Player names and source identifiers","person_id source_system source_key match_method confidence"),
  synthetic_person: describe("Archive-assigned player identities","person_id display_name source_key"),
  dim_team: describe("Team directory","display_name abbreviation team_id"),
  dim_team_version: describe("Historic team names and locations","full_name valid_from valid_to city state conference division arena"),
  team_source_id: describe("Names used by historical sources","team_name league season_end_year source_system source_key"),
  synthetic_team: describe("Archive-assigned team identities","team_id display_name source_key"),
  fact_franchise_history: describe("Reported franchise totals","team_name team_city start_year end_year games wins league_titles"),
  bridge_player_team_season: describe("Team roster listings by season","season_year team_id person_id jersey_number position"),
  fact_roster_spell: describe("Dated roster spells","team_id person_id start_date end_date first_game last_game games date_basis"),
  fact_transaction: describe("Trades and transactions","transaction_date league kind description source","Follow reported trades, signings, waivers and other roster moves."),
  bridge_transaction_party: describe("People and teams in a move","position role label person_id team_id coach_key"),
  fact_coach_season: describe("Coaching history","season_year team_id coach_name wins losses coaches_in_season"),
  fact_draft_pick: describe("Draft picks","draft_year overall_pick round_number player_name team_id organization","Browse draft classes by year, pick and team."),
  fact_draft_combine: describe("Draft combine measurements","season player_name position height_wo_shoes_ft_in weight wingspan_ft_in max_vertical_leap lane_agility_time","Look up measurements and drills where the combine reported them."),
  fact_award_vote: describe("Award voting","season_end_year award player_name first_place_votes pts_won pts_max share winner","See how votes and points were distributed among candidates."),
  fact_player_honor: describe("All-league and defensive honors","season_end_year league honor honor_team player_name position"),
  fact_all_star_selection: describe("All-Star selections","season_end_year player_name all_star_team replaced"),
  fact_player_award: describe("League award listings","season award_type description month week conference all_nba_team_number"),
  fact_player_salary: describe("Reported player salaries","season_end_year person_id team_id salary_usd source sources_agreeing","View reported salary by player, team and season."),
  nba_schedule_fixture: describe("Schedule publication history","game_date tipoff_at fixture_observed_at fixture_source"),
  pregame_fixture: describe("Latest published fixtures","game_date away_team_id home_team_id tipoff_at fixture_source"),
  injury_report_snapshot: describe("Injury report history","report_time player_name team_id status reason source resolution_status"),
  injury_report_final_pregame: describe("Pregame report and later participation","report_time player_name status participation_status official_inactive source"),
  injury_report_team_name: describe("Team names used on injury reports","name team_id"),
  fact_tracking_season: describe("Season tracking and hustle details","season_year season_type entity measure person_id team_id"),
  fact_player_season_estimated: describe("Estimated player season stats","season_year person_id team_id gp min e_off_rating e_def_rating e_net_rating e_pace"),
  fact_season_matchup: describe("Offense–defense matchup details","season_id off_player_id def_player_id partial_poss matchup_fga matchup_fgm matchup_fg_pct"),
};

export const sections = [
  { title:"Seasons, standings & events", description:"Follow seasons across the NBA, BAA and ABA, plus All-Star tournament formats.",
    links:["dim_season","game_result_all_leagues","regular_standings_all_leagues","aba_regular_standings","dim_event_edition","event_period_format"] },
  { title:"Draft & honors", description:"Start at draft night, trace combine measurements, and see who received the votes.",
    links:["fact_draft_pick","fact_draft_combine","fact_award_vote","fact_player_honor","fact_all_star_selection","fact_player_award"] },
  { title:"Teams & roster moves", description:"Look up coaching records, historic team names, trades, roster listings and salaries.",
    links:["fact_franchise_history","fact_coach_season","fact_transaction","bridge_player_team_season","fact_player_salary"] },
  { title:"Arenas & referees", description:"Find where games were played and who officiated.",
    links:["dim_arena","dim_official","fact_game_official"] },
];

export function historyLink(relation:string,column?:string,value?:string) {
  const page=records[relation];
  return page ? href("history",page.slug,column&&value?{field:column,q:value}:undefined) : href("history");
}
