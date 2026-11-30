import { ArrowRight } from "lucide-react";
import { href } from "./api";
import { researchDefaultHref } from "./research-output";
import { Panel } from "./ui";

type ResearchLink = {
  title: string;
  description: string;
  route: string;
  id?: string;
};

const links: ResearchLink[] = [
  { title: "Find stats", description: "Search game, season and career stats, streaks and spans.", route: "finder" },
  { title: "Compare players and teams", description: "Compare careers and seasons or see actual head-to-head games.", route: "postseason", id: "versus" },
  { title: "Shooting", description: "Explore shot locations, efficiency and shooting context across games.", route: "shooting" },
  { title: "Lineups and possessions", description: "Find possessions and compare five-player units and on/off splits.", route: "lineups" },
  { title: "Postseason history", description: "Follow playoff series, champions and franchise postseason results.", route: "postseason", id: "bracket" },
  { title: "Front office", description: "Find transactions, explore reported salaries and build trade scenarios.", route: "front-office" },
];

export function Research() {
  return <>
    <div className="headline"><h1>Research</h1></div>
    <div className="history-grid">
      {links.map(link => <Panel key={link.title} title={link.title}>
        <p className="panel-caption">{link.description}</p>
        <a className="control button-link" href={(link.id ? undefined : researchDefaultHref(link.route)) ?? href(link.route, link.id)} aria-label={`Open ${link.title.toLowerCase()}`}>
          Open <ArrowRight size={15}/>
        </a>
      </Panel>)}
    </div>
    <Panel title="Event finder">
      <p className="panel-caption">Search individual plays across games or rank players by matching events.</p>
      <a className="control button-link" href={researchDefaultHref("event-finder") ?? href("event-finder")}>
        Open event finder <ArrowRight size={15}/>
      </a>
    </Panel>
    <Panel title="WNBA &amp; college finders">
      <p className="panel-caption">Search player and team games or seasons across the WNBA and men’s and women’s Division I.</p>
      <a className="control button-link" href={researchDefaultHref("competition-finder") ?? href("competition-finder")}>
        Open WNBA &amp; college finders <ArrowRight size={15}/>
      </a>
    </Panel>
  </>;
}
