const fields = [
  "draft_school", "draft_year", "draft_round", "draft_pick", "draft_team",
  "min_age", "max_age", "birthday", "player_role",
  "bio_position", "min_height", "max_height",
] as const;

export function readPlayerContext(parameters: URLSearchParams) {
  return Object.fromEntries(fields.map(key => [key, parameters.get(key) ?? ""]));
}

export function PlayerContextFields({parameters}: {parameters: URLSearchParams}) {
  const values = readPlayerContext(parameters);
  return <details className="panel-caption" open={Object.values(values).some(Boolean)}>
    <summary>Player context</summary>
    <div className="filters">
      <label>Draft school<input className="control" name="draft_school" defaultValue={values.draft_school}
        placeholder="Exact school name" /></label>
      <label>Draft year<input className="control" name="draft_year" type="number" min={1}
        defaultValue={values.draft_year} /></label>
      <label>Draft round<input className="control" name="draft_round" type="number" min={1}
        defaultValue={values.draft_round} /></label>
      <label>Overall draft pick<input className="control" name="draft_pick" type="number" min={1}
        defaultValue={values.draft_pick} /></label>
      <label>Drafting team<input className="control" name="draft_team" defaultValue={values.draft_team}
        placeholder="Name, abbreviation or ID" /></label>
    </div>
    <div className="filters">
      <label>Minimum age at game<input className="control" name="min_age" type="number" min={0}
        defaultValue={values.min_age} /></label>
      <label>Maximum age at game<input className="control" name="max_age" type="number" min={0}
        defaultValue={values.max_age} /></label>
      <label>Birthday<select className="control" name="birthday" defaultValue={values.birthday}>
        <option value="">Any game date</option><option value="on">On the player’s birthday</option>
      </select></label>
      <label>Lineup role<select className="control" name="player_role" defaultValue={values.player_role}>
        <option value="">Any role</option><option value="starter">Starter</option><option value="reserve">Reserve</option>
      </select></label>
    </div>
    <div className="filters">
      <label>Listed position<select className="control" name="bio_position" defaultValue={values.bio_position}>
        <option value="">Any position</option><option value="guard">Guard</option><option value="forward">Forward</option><option value="center">Center</option>
      </select></label>
      <label>Minimum listed height (inches)<input className="control" name="min_height" type="number" min={1} defaultValue={values.min_height}/></label>
      <label>Maximum listed height (inches)<input className="control" name="max_height" type="number" min={1} defaultValue={values.max_height}/></label>
    </div>
    <p className="panel-caption">Draft filters match one selection. Age uses completed years on the game date.
      Lineup roles require a played box score and five recorded starters. Listed position and height come from the player bio.</p>
  </details>;
}
