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
