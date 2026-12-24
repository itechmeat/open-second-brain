# pulse-web Specification Delta

## MODIFIED Requirements

### Requirement: The page is exposed to the owner only

By default the listener SHALL bind a loopback address and SHALL serve only requests whose `Host` is the bound loopback authority, a loopback name (also on a wildcard bind, which listens on loopback too) or a host name listed in `pulse_web_hosts`. A request whose `Sec-Fetch-Site` or `Origin` names a cross-origin request SHALL be refused `403`, except that a `GET` top-level navigation to the page shell SHALL skip only the `Sec-Fetch-Site` check when the routed path, after removing a configured token prefix, is exactly `/`, `Sec-Fetch-Mode` is `navigate` and `Sec-Fetch-Dest` is `document`. The `Origin` check SHALL still apply to that navigation. `HEAD` SHALL NOT receive the exception. The exception SHALL NOT apply to data routes, installable files, health or writes. No cross-origin permission header SHALL be sent. A bind to any other address SHALL be a machine setting (`pulse_web_bind`, one address) and SHALL require an access token (`pulse_web_token`); without one the service SHALL refuse the listener and keep the loop and the Markdown page working. A wildcard bind SHALL be shown as the loopback address of its family in every address the product names (`status`, `open`, the session block, the Markdown page), and none of those address lines SHALL ever carry the access token. The token SHALL be accepted as an address prefix or as the `Authorization` header, so a reverse proxy can supply it. The page SHALL use no absolute address, and the event stream SHALL pass a buffering proxy. Nothing in the repository SHALL name a real host, domain, address or machine of any installation; the host names a user publishes the page under are the machine setting `pulse_web_hosts`, and code, tests and documentation use the reserved example `pulse.example.org`.

#### Scenario: The installed application starts from a home screen

- **WHEN** a top-level `GET /` navigation carries `Sec-Fetch-Site: cross-site`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document` and `Sec-Fetch-User: ?1`, with no `Origin`
- **THEN** the packaged page shell is served with `200` and `text/html`

#### Scenario: A cross-site navigation to a data route is refused

- **WHEN** a top-level navigation with cross-site fetch marks reaches `/board.json`, `/events`, `/manifest.webmanifest` or an icon
- **THEN** it is refused `403 forbidden origin`

#### Scenario: A framed load of the shell is refused

- **WHEN** a cross-site request to `/` has `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest` `iframe`, `frame`, `embed` or `object`
- **THEN** it is refused `403 forbidden origin`

#### Scenario: A navigation with a foreign origin is refused

- **WHEN** a qualifying top-level navigation to `/` carries an `Origin` from another site
- **THEN** it is refused `403 forbidden origin`

#### Scenario: Other cross-site requests to the shell are refused

- **WHEN** a cross-site request to `/` has `Sec-Fetch-Mode: cors` or `no-cors`, or uses `HEAD` with navigation marks
- **THEN** it is refused `403 forbidden origin`

#### Scenario: A foreign host or origin (A20)
- **WHEN** a request carries a `Host` that is neither the bound authority nor a loopback name nor listed, or an `Origin` of another site
- **THEN** it is refused `403` on every route, before anything is served, and no permission header is sent

#### Scenario: A listed host name (A20)
- **WHEN** `pulse_web_hosts` holds `pulse.example.org` and a request carries that `Host`
- **THEN** it is served like a loopback request

#### Scenario: A wildcard bind (A20)
- **WHEN** `pulse_web_bind` is `0.0.0.0` with a token set, and a request carries the `Host` `localhost` at the bound port
- **THEN** the request is served, `status` and the Markdown page name `127.0.0.1` at that port, and neither line holds the token

#### Scenario: A non-loopback bind without a token (A20)
- **WHEN** `pulse_web_bind` names an address that is not loopback and `pulse_web_token` is unset
- **THEN** the listener is refused, `status` prints `web` `listener-failed` naming `pulse_web_token`, and the Markdown page keeps working

#### Scenario: Through a tunnel
- **WHEN** a tunnel forwards a host name of the owner to the bound loopback address
- **THEN** the page loads, fetches the board and the stream from the same origin, and follows the board with no change of the product

#### Scenario: A token on loopback
- **WHEN** `pulse_web_token` is set and the bind is loopback
- **THEN** a request without the token is `401` and one with it is served
