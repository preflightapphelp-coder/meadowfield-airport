// RemoteTransport — STUB for the next build (needs a 24/7 Node host such as Fly.io or Railway).
//
// Plan (same interface as LocalTransport, so the UI does not change):
//   server:  node runs js/sim/* (they are DOM-free ES modules) for every airport,
//            calling tick(S, dt) at 10–20 Hz while anyone is connected and calendar
//            steps (catchUp) when the room is empty. Saves to Postgres/SQLite by join code.
//   client -> server  { type:'hello', code, name }            join a room with the 4-letter code
//                     { type:'cmd', cmd:{ type:'build', ... } } any command from js/sim/commands.js
//                     { type:'input', x, z }                   stick vector, ~15 Hz
//   server -> client  { type:'snapshot', state }               full state on join / after big changes
//                     { type:'delta', players, vehicles, flights, ... } 10 Hz moving things
//                     { type:'feed', e }                       activity feed / alerts
//   disconnect => setOnline(S, slot, false): avatar leaves, vehicle is released to crew AI.
//
// Nothing in this build calls RemoteTransport; the join screen explains that live
// two-phone sync arrives with the server build.

export class RemoteTransport {
  constructor(url) { this.url = url; this.kind = 'remote'; }
  connect() { return Promise.reject(new Error('Online co-op needs the server build (not in this static prototype).')); }
}
