import { useEffect, useRef, type PointerEvent } from "react";
import { num, str, type Row } from "./api";

const colors = { court: "#efe6d5", line: "#c1a888", home: "#a63824", away: "#28686e", grid: "#e2d9ca", ink: "#665e55" };
const chartFont = '11px "Geist Variable", system-ui, sans-serif';

function useCanvas(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const scale = Math.min(2, Math.max(1, window.devicePixelRatio));
    element.width = width * scale;
    element.height = height * scale;
    const context = element.getContext("2d");
    if (!context) return;
    context.scale(scale, scale);
    draw(context);
  }, [width, height, draw]);
  return ref;
}

export type ScorePoint = {
  label: string;
  home: number;
  away: number;
  period: number;
  action?: number;
};

export function ScoreTrace({ points, onPoint, active }: { points: ScorePoint[]; onPoint: (point: ScorePoint) => void; active?: number }) {
  const width = 760;
  const height = 178;
  const left = 44;
  const right = width - 19;
  const middle = 77;
  const range = Math.max(5, ...points.map(point => Math.abs(point.home - point.away)));
  const step = (right - left) / Math.max(1, points.length - 1);
  const y = (margin: number) => middle - margin * (61 / range);

  const ref = useCanvas(width, height, context => {
    context.font = chartFont;
    context.textBaseline = "middle";
    context.lineWidth = 1;
    context.fillStyle = colors.ink;
    const labels = [-Math.ceil(range), 0, Math.ceil(range)];
    for (const tick of labels) {
      const at = y(tick);
      context.strokeStyle = tick ? colors.grid : "#c4b7a5";
      context.beginPath();
      context.moveTo(left, at);
      context.lineTo(right, at);
      context.stroke();
      context.textAlign = "right";
      context.fillText(tick > 0 ? "+" + tick : String(tick), left - 9, at);
    }
    for (const [index, point] of points.entries()) {
      const end = index === points.length - 1;
      const start = index === 0 || points[index - 1].period !== point.period;
      if (start || end) {
        const x = left + index * step;
        if (start && index > 0) {
          context.beginPath();
          context.strokeStyle = colors.grid;
          context.moveTo(x, 13);
          context.lineTo(x, 143);
          context.stroke();
        }
        context.textAlign = index === 0 ? "left" : end ? "right" : "center";
        context.fillText(end ? "End" : point.label, x, height - 14);
      }
    }
    const outline = (line: boolean) => {
      context.beginPath();
      if (points.length) {
        context.moveTo(left, y(points[0].home - points[0].away));
        points.forEach((point, index) => context.lineTo(left + index * step, y(point.home - point.away)));
        if (!line) {
          context.lineTo(left + (points.length - 1) * step, middle);
          context.lineTo(left, middle);
          context.closePath();
        }
      }
    };
    const gradient = context.createLinearGradient(0, 0, 0, 154);
    gradient.addColorStop(0, "#b9432940");
    gradient.addColorStop(.499, "#b9432908");
    gradient.addColorStop(.501, "#25667208");
    gradient.addColorStop(1, "#25667240");
    outline(false);
    context.fillStyle = gradient;
    context.fill();
    outline(true);
    context.strokeStyle = colors.home;
    context.lineWidth = 2;
    context.stroke();
    for (const [index, point] of points.entries()) {
      if (points.length < 14 || point.action === active && active !== undefined) {
        context.fillStyle = point.home >= point.away ? colors.home : colors.away;
        context.beginPath();
        context.arc(left + index * step, y(point.home - point.away), point.action === active && active !== undefined ? 5 : 3, 0, 2 * Math.PI);
        context.fill();
      }
    }
  });
  function select(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointer = (event.clientX - bounds.left) * width / bounds.width;
    const index = Math.max(0, Math.min(points.length - 1, Math.round((pointer - left) / step)));
    if (points[index]) onPoint(points[index]);
  }
  return <canvas className="score-canvas" ref={ref} aria-label="Score margin, positive for the home team. Use the period and event controls for keyboard access." role="img" onPointerDown={select} />;
}

const courtWidth = 500;
const courtHeight = 368;
const hoopY = 51;

function courtPoint(row: Row) {
  const x = num(row, "x_tenths_of_foot");
  const y = num(row, "y_tenths_of_foot");
  if (row.geometry_status !== "reported" || x == null || y == null) return null;
  const point = { x: x + courtWidth / 2, y: y + hoopY };
  return point.x < 0 || point.x > courtWidth || point.y < 0 || point.y > courtHeight ? null : point;
}

export function drawnAttempts(rows: Row[]) {
  return rows.filter(row => courtPoint(row));
}

export function Court({ attempts, homeId, activeKey, onAttempt }: { attempts: Row[]; homeId: string; activeKey?: string; onAttempt?: (row: Row) => void }) {
  const ref = useCanvas(courtWidth, courtHeight, context => {
    context.fillStyle = colors.court;
    context.fillRect(0, 0, courtWidth, courtHeight);
    context.strokeStyle = "#d7c6aa";
    context.lineWidth = 1;
    for (let x = 23; x < courtWidth; x += 23) {
      context.beginPath(); context.moveTo(x, 0); context.lineTo(x, courtHeight); context.stroke();
    }
    context.strokeStyle = colors.line;
    context.lineWidth = 1.6;
    context.strokeRect(1, 1, courtWidth - 2, courtHeight - 2);
    context.strokeRect(170, 0, 160, 190);
    context.strokeRect(190, 0, 120, 190);
    const arc = (x: number,y: number,r: number,start: number,end: number) => {
      context.beginPath(); context.arc(x,y,r,start,end); context.stroke();
    };
    arc(250,190,60,0,2*Math.PI);
    arc(250,hoopY,40,0,Math.PI);
    arc(250,hoopY,7.5,0,2*Math.PI);
    context.beginPath(); context.moveTo(220,40); context.lineTo(280,40); context.stroke();
    const corner = Math.acos(220 / 237.5);
    const endpointY = hoopY + Math.sqrt(237.5 ** 2 - 220 ** 2);
    context.beginPath();
    context.moveTo(470, 0); context.lineTo(470, endpointY);
    context.arc(250, hoopY, 237.5, corner, Math.PI - corner);
    context.lineTo(30, 0); context.stroke();
    attempts.filter(row => row.attempt_key !== activeKey).forEach(row => draw(row));
    const active = attempts.find(row => row.attempt_key === activeKey);
    if (active) draw(active, true);

    function draw(row: Row, selected = false) {
      const point = courtPoint(row);
      if (!point) return;
      const color = str(row,"team_id") === homeId ? colors.home : colors.away;
      context.lineWidth = selected ? 3 : 1.5;
      context.strokeStyle = color;
      context.fillStyle = color;
      context.globalAlpha = selected ? 1 : .82;
      const radius = selected ? 7 : 4.2;
      if (row.made) {
        context.beginPath(); context.arc(point.x,point.y,radius,0,2*Math.PI); context.fill();
      } else {
        context.beginPath();
        context.moveTo(point.x-radius,point.y-radius); context.lineTo(point.x+radius,point.y+radius);
        context.moveTo(point.x+radius,point.y-radius); context.lineTo(point.x-radius,point.y+radius);
        context.stroke();
      }
      if (selected) {
        context.strokeStyle = "#362b23";
        arc(point.x,point.y,11,0,2*Math.PI);
      }
      context.globalAlpha = 1;
    }
  });
  function pick(event: PointerEvent<HTMLCanvasElement>) {
    if (!onAttempt) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const at = { x: (event.clientX - bounds.left) * courtWidth / bounds.width, y: (event.clientY - bounds.top) * courtHeight / bounds.height };
    let nearest: Row | undefined;
    let distance = 14;
    for (const row of attempts) {
      const point = courtPoint(row);
      if (!point) continue;
      const delta = Math.hypot(point.x - at.x, point.y - at.y);
      if (delta < distance) { nearest = row; distance = delta; }
    }
    if (nearest) onAttempt(nearest);
  }
  return <canvas className="court-canvas" aria-label="Half court with located shot observations. Made shots are dots, misses are crosses. The attempt list provides keyboard access." role="img" ref={ref} onPointerDown={pick} />;
}

export function Rotations({ rows, label }: { rows: Row[]; label: string }) {
  const players = new Map<string, Row[]>();
  const max = Math.max(1, ...rows.map(row => num(row,"out_time_real") ?? 0));
  for (const row of rows) {
    const id = str(row,"person_id");
    players.set(id, [...(players.get(id) ?? []), row]);
  }
  return <div className="rotation" aria-label={label}>
    {[...players.values()].map(moments => <div key={str(moments[0],"person_id")} className="rotation-row">
      <span>{str(moments[0],"display_name")}</span><div className="rotation-track">
        {moments.map((row,index) => {
          const start = (num(row,"in_time_real") ?? 0) / max;
          const end = (num(row,"out_time_real") ?? 0) / max;
          return <span className="rotation-span" title={start === end ? "Zero-duration observation" : undefined} key={index}
            style={{left: (start*100) + "%", width: Math.max(.35,(end-start)*100) + "%"}} />;
        })}
      </div>
    </div>)}
  </div>;
}
