# Deployment

The public game runs at <https://play.allenliu.ca> as one free [Render](https://render.com) web
service. One Node.js process serves both the built page and the `/ws` WebSocket on the same port.
[render.yaml](render.yaml) holds every setting. No secrets are needed.

The portfolio at <https://allenliu.ca> is a separate repository on GitHub Pages. It only links here, so
neither site's deployment affects the other.

## Releasing a change

1. Work on a branch. Pushing a branch deploys nothing.
2. Merge into `main`.
3. Render builds that commit and switches to it once `/` answers 200. If the build fails, the previous
   version stays up.

**A deploy ends every match in progress**, because rooms live only in the server's memory. Merge when nobody
is playing. To push to `main` without deploying, put `[skip render]` in the commit message.

To undo a release, open the service in Render, then **Deploys**, and choose **Rollback** on an earlier deploy.
This turns auto-deploy off: turn it back on under **Settings** once `main` is fixed.

## First-time setup

`render.yaml` must be on `main` first.

1. Sign in at <https://dashboard.render.com> with GitHub, on the free Hobby plan.
2. Choose **New > Blueprint** and connect `allenuh/midnight-masquerade`, giving Render access to that
   repository only. Connecting through GitHub is what makes auto-deploy work; pasting a public URL does not.
3. Check that it shows one **Free** web service, then apply it.
4. When the deploy is live, copy the `onrender.com` address from the top of the service's page, open it and
   host a room. Expect a suffix on the name: `midnight-masquerade.onrender.com` is an unrelated app, so never
   point DNS at it.
5. Add the DNS record at Porkbun (**Domain Management > allenliu.ca > DNS**):

   | Type | Host | Answer | TTL |
   | --- | --- | --- | --- |
   | CNAME | `play` | the hostname copied in step 4, without `https://` | 600 |

   Leave every other record alone: the root `A` records and `www` belong to the portfolio.
6. In the service, open **Settings > Custom Domains** and press **Verify** beside `play.allenliu.ca`. Render
   then issues the HTTPS certificate and renews it by itself.

## Limits of the free plan

- **Cold starts.** After 15 minutes without traffic the server stops. The next visitor waits about a minute
  on Render's loading page. Any open rooms are lost.
- **Restarts.** Render may restart a free service at any time, which also ends matches.
- **5 GB of outbound traffic a month.** Measured before sound was added: about 4.7 MB for a new visitor's
  first load, and 160 KB/s for a full room, or roughly 28 MB per three-minute match. Without a payment method,
  Render stops the service until the next month when this runs out; with one, it bills the extra. Usage is
  on Render's Billing page.
- **750 running hours a month**, enough for this service alone to run all month.
- **One instance only.** Players on a second instance could not see each other's rooms.

CPU and memory are not the constraint: held to the free plan's 0.1 CPU and 512 MB, the server ran four full
rooms at 30 updates a second, using about 2.5% of a core and 75 MB.

## Discord

The game also runs inside Discord as an Activity, from this same server. Nothing on Render changes.

1. At <https://discord.com/developers/applications> create an application.
2. **Installation**: tick both **User Install** and **Guild Install**.
3. **Activities > Settings**: enable Activities. Leave iOS and Android off, as the game needs a keyboard or mouse.
4. **Activities > URL Mappings**: map the prefix `/` to the target `play.allenliu.ca`, without `https://`.
5. In Discord, turn on **User Settings > Advanced > Developer Mode**, join a voice channel in a server with
   fewer than 25 members, and open the game from the App Launcher.

Until Discord verifies the application, only its developer team and invited testers can open it.

To try a branch first, map `/` to a tunnel instead of the live site. Run `npm run playtest`, then in another
terminal `cloudflared tunnel --url http://localhost:5173`, and use the `trycloudflare.com` address it prints.
Change the mapping back afterwards: someone else could be given that address.

## Debug features

These are in the public build. They reach only the room of whoever uses them:

- `?debug=1` adds the test room, which starts a round with dummy players.
- The `` ` `` key opens the debug menu. In a round, only the room's host can use its clock and exorcise buttons.

`DEBUG_SERVER` is off unless set in Render's environment.

## Checking the production build locally

```
npm run playtest
```

This builds and serves the game as Render does, at <http://127.0.0.1:5173>. `npm run dev` is unchanged.
