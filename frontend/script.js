/* =========================================================
   GPS Route Finder - Frontend logic
   Auth · Dijkstra · Route map · History · UI helpers
   ========================================================= */

(function () {
    "use strict";

    /* ---------------- Config ---------------- */

    const SESSION_KEY = "grf_session";
    const HISTORY_KEY = "grf_history";
    const USERS_KEY = "grf_users";
    const PROFILE_KEY = "grf_profile";
    const LEGACY_HISTORY_KEY = "grf_history";
    const LEGACY_PROFILE_KEY = "grf_profile";
    const DEMO_USER = "admin";
    const DEMO_PASS = "1234";
    const AVG_SPEED_KMH = 55;
    const API_BASE = (window.API_BASE || "http://localhost:5000");
    const MAP_W = 640, MAP_H = 380, MAP_PAD = 46;

    /* Travel profiles power the cost / emissions estimator */
    const TRAVEL_PROFILES = {
        car:  { label: "Car",  speed: AVG_SPEED_KMH, costPerKm: 8, co2PerKm: 0.18, note: "Petrol car, 55 km/h" },
        ev:   { label: "EV",   speed: 55, costPerKm: 2.5, co2PerKm: 0.05, note: "Electric car, 55 km/h" },
        bus:  { label: "Bus",  speed: 40, costPerKm: 4,   co2PerKm: 0.09, note: "Shared bus, 40 km/h" },
        cycle:{ label: "Cycle",speed: 20, costPerKm: 0,   co2PerKm: 0,    note: "Cycle, 20 km/h" }
    };

    /* Locations = graph nodes (approx. coordinates for the map) */
    const LOCATIONS = {
        Bangalore:    { lat: 12.97, lng: 77.59 },
        Chitradurga:  { lat: 14.24, lng: 76.40 },
        Hassan:       { lat: 13.00, lng: 76.10 },
        Kolar:        { lat: 13.14, lng: 78.13 },
        Kunigal:      { lat: 13.09, lng: 77.35 },
        Mandya:       { lat: 12.52, lng: 76.90 },
        Mysore:       { lat: 12.30, lng: 76.65 },
        Tumkur:       { lat: 13.34, lng: 77.10 }
    };

    /* Roads = weighted edges (distance in km, undirected) */
    const EDGES = [
        ["Bangalore", "Tumkur", 70],
        ["Bangalore", "Kolar", 68],
        ["Bangalore", "Mandya", 100],
        ["Bangalore", "Mysore", 145],
        ["Bangalore", "Hassan", 185],
        ["Tumkur", "Kunigal", 45],
        ["Tumkur", "Chitradurga", 120],
        ["Kunigal", "Hassan", 100],
        ["Hassan", "Mysore", 120],
        ["Mandya", "Mysore", 45],
        ["Chitradurga", "Hassan", 170]
    ];

    /* Build adjacency list */
    const GRAPH = {};
    Object.keys(LOCATIONS).forEach(function (name) { GRAPH[name] = []; });
    EDGES.forEach(function (e) {
        GRAPH[e[0]].push({ to: e[1], w: e[2] });
        GRAPH[e[1]].push({ to: e[0], w: e[2] });
    });

    /* Roads the user has "closed" in the Detour Lab (a Set of sorted keys) */
    const closedRoads = new Set();

    /* Currently displayed route, used by alternatives and the trip simulator */
    let currentView = null;
    let selectedRoute = null;
    const simulation = { frame: null, playing: false, progress: 0, speed: 1, lastTs: 0, points: [], minutes: 0 };

    /* ---------------- Small helpers ---------------- */

    const $ = function (sel) { return document.querySelector(sel); };

    function esc(str) {
        return String(str).replace(/[&<>"']/g, function (c) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
        });
    }

    function roadKey(a, b) { return [a, b].sort().join("|"); }

    function readJSON(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function writeJSON(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full */ }
    }

    function currentDisplayName() {
        const session = getSession();
        return String((session && session.username) || DEMO_USER);
    }

    function accountId(name) {
        return String(name || DEMO_USER).trim().toLowerCase();
    }

    function historyKey(name) {
        return HISTORY_KEY + ":" + accountId(name || currentDisplayName());
    }

    function profileKey(name) {
        return PROFILE_KEY + ":" + accountId(name || currentDisplayName());
    }

    function migrateLegacyData() {
        try {
            const oldHistory = localStorage.getItem(LEGACY_HISTORY_KEY);
            if (oldHistory) {
                const adminHistory = historyKey(DEMO_USER);
                if (!localStorage.getItem(adminHistory)) localStorage.setItem(adminHistory, oldHistory);
                localStorage.removeItem(LEGACY_HISTORY_KEY);
            }
            const oldProfile = localStorage.getItem(LEGACY_PROFILE_KEY);
            if (oldProfile) {
                const adminProfile = profileKey(DEMO_USER);
                if (!localStorage.getItem(adminProfile)) localStorage.setItem(adminProfile, oldProfile);
                localStorage.removeItem(LEGACY_PROFILE_KEY);
            }
        } catch (e) { /* storage unavailable */ }
    }

    function toast(message, type) {
        const host = $("#toastHost");
        if (!host) return;
        const el = document.createElement("div");
        el.className = "toast " + (type || "info");
        el.textContent = message;
        host.appendChild(el);
        setTimeout(function () { el.classList.add("show"); }, 20);
        setTimeout(function () {
            el.classList.remove("show");
            setTimeout(function () { el.remove(); }, 350);
        }, 2800);
    }

    function formatTime(minutes) {
        const h = Math.floor(minutes / 60);
        const m = Math.round(minutes % 60);
        if (h === 0) return m + " min";
        return h + " h " + (m > 0 ? m + " min" : "");
    }

    function formatDate(ts) {
        const d = new Date(ts);
        return d.toLocaleDateString(undefined, { day: "2-digit", month: "short" }) +
               ", " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    }

    function getProfile() {
        const key = readJSON(profileKey(), "car");
        return TRAVEL_PROFILES[key] || TRAVEL_PROFILES.car;
    }

    function tripMinutes(distance, profile) {
        return (distance / (profile || getProfile()).speed) * 60;
    }

    function haversine(a, b) {
        const R = 6371;
        const toRad = function (v) { return v * Math.PI / 180; };
        const dLat = toRad(b.lat - a.lat);
        const dLng = toRad(b.lng - a.lng);
        const s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) *
                  Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * R * Math.asin(Math.sqrt(s));
    }

    function nearestLocation(lat, lng) {
        const here = { lat: lat, lng: lng };
        let best = null;
        Object.keys(LOCATIONS).forEach(function (name) {
            const km = haversine(here, LOCATIONS[name]);
            if (!best || km < best.km) best = { name: name, km: km };
        });
        return best;
    }

    /* Tarjan low-link analysis: which single city or road can break the network? */
    function analyzeNetwork(closed) {
        const adj = {};
        const names = Object.keys(LOCATIONS);
        names.forEach(function (n) { adj[n] = []; });
        EDGES.forEach(function (e) {
            if (closed && closed.has(roadKey(e[0], e[1]))) return;
            adj[e[0]].push(e[1]);
            adj[e[1]].push(e[0]);
        });

        const disc = {}, low = {}, parent = {}, articulation = {};
        const bridges = [];
        let timer = 0;

        function dfs(u) {
            disc[u] = low[u] = ++timer;
            let children = 0;
            adj[u].forEach(function (v) {
                if (!disc[v]) {
                    children++;
                    parent[v] = u;
                    dfs(v);
                    low[u] = Math.min(low[u], low[v]);
                    if (low[v] > disc[u]) bridges.push(roadKey(u, v));
                    if (parent[u] === undefined ? children > 1 : low[v] >= disc[u]) articulation[u] = true;
                } else if (v !== parent[u]) {
                    low[u] = Math.min(low[u], disc[v]);
                }
            });
        }

        let components = 0;
        names.forEach(function (n) {
            if (disc[n]) return;
            components++;
            dfs(n);
        });

        let diameter = 0;
        for (let i = 0; i < names.length; i++) {
            for (let j = i + 1; j < names.length; j++) {
                const r = dijkstra(names[i], names[j], closed);
                if (r && r.distance > diameter) diameter = r.distance;
            }
        }

        const degreeRanking = names.map(function (n) {
            return { name: n, degree: adj[n].length };
        }).sort(function (a, b) { return b.degree - a.degree; });

        return {
            bridges: bridges,
            articulation: Object.keys(articulation),
            components: components,
            connected: components === 1,
            diameter: diameter,
            degreeRanking: degreeRanking
        };
    }

    /* Enumerate simple paths near the optimum, then rank them by distance. */
    function enumerateRoutes(source, destination, closed, limitCount) {
        const best = dijkstra(source, destination, closed);
        if (!best) return [];

        const maxDistance = Math.max(best.distance + 60, best.distance * 1.6);
        const found = [];
        const seen = {};
        const visited = {};
        visited[source] = true;

        function walk(node, distance, path) {
            if (found.length >= (limitCount || 3) * 12 || distance > maxDistance) return;
            if (node === destination) {
                const key = path.join("|");
                if (!seen[key]) {
                    seen[key] = true;
                    found.push({ path: path.slice(), distance: distance, hops: path.length - 1, visited: [] });
                }
                return;
            }
            GRAPH[node].forEach(function (edge) {
                if (visited[edge.to] || (closed && closed.has(roadKey(node, edge.to)))) return;
                visited[edge.to] = true;
                walk(edge.to, distance + edge.w, path.concat(edge.to));
                visited[edge.to] = false;
            });
        }

        walk(source, 0, [source]);
        return found.sort(function (a, b) { return a.distance - b.distance; }).slice(0, limitCount || 3);
    }

    function overlapPercent(a, b) {
        const ea = edgeSetOf(a.path), eb = edgeSetOf(b.path);
        const keys = Object.keys(ea);
        let shared = 0;
        keys.forEach(function (k) { if (eb[k]) shared++; });
        return Math.round((shared / Math.min(keys.length, Object.keys(eb).length)) * 100);
    }

    /* ---------------- Auth ---------------- */

    function getSession() { return readJSON(SESSION_KEY, null); }

    function requireAuth() {
        const session = getSession();
        if (!session) {
            window.location.replace("index.html");
            return null;
        }
        const user = session.username || DEMO_USER;
        document.querySelectorAll("#navUser, #welcomeUser").forEach(function (el) {
            el.textContent = user;
        });
        return session;
    }

    window.logout = function () {
        localStorage.removeItem(SESSION_KEY);
        toast("Logged out successfully", "success");
        setTimeout(function () { window.location.href = "index.html"; }, 400);
    };

    /* Registered users (localStorage-backed, admin is always allowed) */

    function getUsers() {
        const list = readJSON(USERS_KEY, []);
        return Array.isArray(list) ? list : [];
    }

    function findUser(username) {
        const name = String(username || "").trim().toLowerCase();
        return getUsers().find(function (u) {
            return String(u.username).toLowerCase() === name;
        }) || null;
    }

    function isValidCredentials(username, password) {
        if (username === DEMO_USER && password === DEMO_PASS) return true;
        const user = findUser(username);
        return !!user && user.password === password;
    }

    function showAuthView(view) {
        const loginView = $("#loginView");
        const signupView = $("#signupView");
        if (!loginView || !signupView) return;
        loginView.hidden = view !== "login";
        signupView.hidden = view !== "signup";
    }

    function initLogin() {
        if (getSession()) { window.location.replace("dashboard.html"); return; }

        const form = $("#loginForm");
        if (!form) return;

        const msg = $("#loginMessage");
        const signupForm = $("#signupForm");
        const signupMsg = $("#signupMessage");

        /* Switch between sign in / sign up */
        $("#toSignup").addEventListener("click", function () {
            showAuthView("signup");
            if (signupMsg) { signupMsg.className = "form-message"; signupMsg.textContent = ""; }
            $("#signupUsername").focus();
        });

        $("#toLogin").addEventListener("click", function () {
            showAuthView("login");
            if (msg) { msg.className = "form-message"; msg.textContent = ""; }
            $("#username").focus();
        });

        /* Sign up: create a new user account */
        if (signupForm) {
            signupForm.addEventListener("submit", function (event) {
                event.preventDefault();

                const username = $("#signupUsername").value.trim();
                const password = $("#signupPassword").value;
                const confirm = $("#signupConfirm").value;

                function fail(text) {
                    signupMsg.className = "form-message error";
                    signupMsg.textContent = text;
                }

                if (!username || !password || !confirm) {
                    return fail("Please fill in all fields.");
                }
                if (username.length < 3) {
                    return fail("Username must be at least 3 characters.");
                }
                if (!/^[a-zA-Z0-9_.]+$/.test(username)) {
                    return fail("Username can only contain letters, numbers, _ and .");
                }
                if (username.toLowerCase() === DEMO_USER) {
                    return fail("That username is reserved. Please pick another.");
                }
                if (password.length < 4) {
                    return fail("Password must be at least 4 characters.");
                }
                if (password !== confirm) {
                    return fail("Passwords do not match.");
                }
                if (findUser(username)) {
                    return fail("That username is already taken.");
                }

                const users = getUsers();
                users.push({ username: username, password: password, createdAt: Date.now() });
                writeJSON(USERS_KEY, users);
                writeJSON(historyKey(username), []);
                writeJSON(profileKey(username), "car");

                signupMsg.className = "form-message success";
                signupMsg.textContent = "Account created! You can sign in now.";
                toast("Account created for " + username, "success");

                setTimeout(function () {
                    showAuthView("login");
                    $("#username").value = username;
                    $("#password").value = "";
                    $("#password").focus();
                }, 700);
            });
        }

        /* Sign in: admin or any registered user */
        form.addEventListener("submit", function (event) {
            event.preventDefault();

            const username = $("#username").value.trim();
            const password = $("#password").value;

            if (!username || !password) {
                msg.className = "form-message error";
                msg.textContent = "Please enter both username and password.";
                return;
            }

            if (isValidCredentials(username, password)) {
                msg.className = "form-message success";
                msg.textContent = "Login successful! Redirecting…";
                writeJSON(SESSION_KEY, { username: username, loginAt: Date.now() });
                toast("Welcome back, " + username + "!", "success");
                setTimeout(function () { window.location.href = "dashboard.html"; }, 600);
            } else {
                msg.className = "form-message error";
                msg.textContent = "Invalid username or password.";
                toast("Invalid username or password", "error");
            }
        });
    }

    /* ---------------- Dijkstra ---------------- */

    function dijkstra(source, destination, closed) {
        const dist = {};
        const prev = {};
        const visitedOrder = [];
        const settled = {};

        Object.keys(GRAPH).forEach(function (n) { dist[n] = Infinity; });
        dist[source] = 0;

        while (true) {
            let current = null;
            let best = Infinity;

            Object.keys(dist).forEach(function (n) {
                if (!settled[n] && dist[n] < best) { best = dist[n]; current = n; }
            });

            if (current === null) break;

            settled[current] = true;
            visitedOrder.push({ node: current, dist: dist[current] });

            if (current === destination) break;

            GRAPH[current].forEach(function (edge) {
                if (settled[edge.to]) return;
                if (closed && closed.has(roadKey(current, edge.to))) return;
                const alt = dist[current] + edge.w;
                if (alt < dist[edge.to]) {
                    dist[edge.to] = alt;
                    prev[edge.to] = current;
                }
            });
        }

        if (dist[destination] === Infinity) return null;

        const path = [];
        let node = destination;
        while (node) {
            path.unshift(node);
            node = prev[node];
        }

        return {
            path: path,
            distance: dist[destination],
            visited: visitedOrder,
            hops: path.length - 1
        };
    }

    /* ---------------- Route map (SVG) ---------------- */

    function edgeSetOf(path) {
        const set = {};
        for (let i = 0; i < path.length - 1; i++) {
            set[roadKey(path[i], path[i + 1])] = true;
        }
        return set;
    }

    function mapPoint(name) {
        const names = Object.keys(LOCATIONS);
        const lats = names.map(function (n) { return LOCATIONS[n].lat; });
        const lngs = names.map(function (n) { return LOCATIONS[n].lng; });
        const minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
        const minLng = Math.min.apply(null, lngs), maxLng = Math.max.apply(null, lngs);
        const loc = LOCATIONS[name];
        return {
            x: MAP_PAD + ((loc.lng - minLng) / (maxLng - minLng || 1)) * (MAP_W - MAP_PAD * 2),
            y: MAP_PAD + ((maxLat - loc.lat) / (maxLat - minLat || 1)) * (MAP_H - MAP_PAD * 2)
        };
    }

    function pointAlongPolyline(points, t) {
        if (!points.length) return { x: 0, y: 0 };
        if (points.length === 1) return points[0];
        const lengths = [];
        let total = 0;
        for (let i = 1; i < points.length; i++) {
            const len = Math.sqrt(Math.pow(points[i].x - points[i - 1].x, 2) +
                                  Math.pow(points[i].y - points[i - 1].y, 2));
            lengths.push(len);
            total += len;
        }
        let remaining = Math.min(1, Math.max(0, t)) * total;
        for (let i = 0; i < lengths.length; i++) {
            if (remaining <= lengths[i] || i === lengths.length - 1) {
                const ratio = lengths[i] ? Math.min(1, remaining / lengths[i]) : 0;
                return {
                    x: points[i].x + (points[i + 1].x - points[i].x) * ratio,
                    y: points[i].y + (points[i + 1].y - points[i].y) * ratio
                };
            }
            remaining -= lengths[i];
        }
        return points[points.length - 1];
    }

    function buildMap(path, closed, ghostPath, showVehicle) {
        const names = Object.keys(LOCATIONS);
        const pathEdges = edgeSetOf(path);
        const vehicle = showVehicle ? pointAlongPolyline(path.map(mapPoint), 0) : null;

        let svg = '<svg viewBox="0 0 ' + MAP_W + ' ' + MAP_H + '" class="route-map" role="img" aria-label="Route map">';

        /* grid */
        for (let gx = 0; gx <= MAP_W; gx += 40) {
            svg += '<line x1="' + gx + '" y1="0" x2="' + gx + '" y2="' + MAP_H + '" class="map-grid"/>';
        }
        for (let gy = 0; gy <= MAP_H; gy += 40) {
            svg += '<line x1="0" y1="' + gy + '" x2="' + MAP_W + '" y2="' + gy + '" class="map-grid"/>';
        }

        /* all roads (closed roads in red, active route in blue) */
        EDGES.forEach(function (e) {
            const key = roadKey(e[0], e[1]);
            const a = mapPoint(e[0]), b = mapPoint(e[1]);
            const isClosed = !!(closed && closed.has(key));
            let cls = "map-edge";
            if (isClosed) cls += " closed";
            else if (pathEdges[key]) cls += " active";
            svg += '<line x1="' + a.x.toFixed(1) + '" y1="' + a.y.toFixed(1) +
                   '" x2="' + b.x.toFixed(1) + '" y2="' + b.y.toFixed(1) +
                   '" class="' + cls + '"/>';
        });

        /* ghost of the original (pre-closure) route */
        if (ghostPath && ghostPath.length > 1) {
            const gp = ghostPath.map(function (n) { const p = mapPoint(n); return p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ");
            svg += '<polyline points="' + gp + '" class="map-path ghost"/>';
        }

        /* highlighted path with animation */
        const pts = path.map(function (n) { const p = mapPoint(n); return p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ");
        svg += '<polyline points="' + pts + '" class="map-path"/>';

        /* nodes */
        names.forEach(function (n) {
            const p = mapPoint(n);
            const inPath = path.indexOf(n) !== -1;
            const isEnd = n === path[0] || n === path[path.length - 1];
            const cls = "map-node" + (isEnd ? " end" : inPath ? " on-path" : "");
            svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (isEnd ? 9 : 6) +
                   '" class="' + cls + '"/>';
            svg += '<text x="' + p.x.toFixed(1) + '" y="' + (p.y - 14).toFixed(1) +
                   '" class="map-label' + (inPath ? " on-path" : "") + '">' + esc(n) + "</text>";
        });

        if (vehicle) {
            svg += '<circle id="mapVehicleHalo" cx="' + vehicle.x.toFixed(1) + '" cy="' + vehicle.y.toFixed(1) +
                   '" r="13" class="map-vehicle-halo"/>';
            svg += '<circle id="mapVehicle" cx="' + vehicle.x.toFixed(1) + '" cy="' + vehicle.y.toFixed(1) +
                   '" r="6" class="map-vehicle"/>';
        }

        svg += "</svg>";
        return svg;
    }

    /* ---------------- Route page ---------------- */

    function initRoutePage() {
        const sourceSel = $("#source");
        const destSel = $("#destination");
        if (!sourceSel || !destSel) return;

        Object.keys(LOCATIONS).sort().forEach(function (name) {
            sourceSel.insertAdjacentHTML("beforeend", '<option value="' + esc(name) + '">' + esc(name) + "</option>");
            destSel.insertAdjacentHTML("beforeend", '<option value="' + esc(name) + '">' + esc(name) + "</option>");
        });

        const profileSel = $("#travelProfile");
        if (profileSel) {
            profileSel.value = readJSON(profileKey(), "car");
            if (!TRAVEL_PROFILES[profileSel.value]) profileSel.value = "car";
            const privacyUser = $("#routePrivacyUser");
            if (privacyUser) privacyUser.textContent = currentDisplayName();
            profileSel.addEventListener("change", function () {
                writeJSON(profileKey(), profileSel.value);
                const profile = getProfile();
                toast("Profile set to " + profile.label + " · " + profile.note, "info");
                if (currentView && selectedRoute) renderRouteDetails(selectedRoute);
                if (currentView) renderAlternatives(currentView.alternatives, selectedRoute);
            });
        }

        const locateBtn = $("#locateBtn");
        if (locateBtn) locateBtn.addEventListener("click", locateNearestCity);

        $("#swapBtn").addEventListener("click", function () {
            const a = sourceSel.value;
            sourceSel.value = destSel.value;
            destSel.value = a;
            refreshIfShown();
        });

        $("#routeForm").addEventListener("submit", function (event) {
            event.preventDefault();
            findRoute();
        });

        const reset = $("#resetClosures");
        if (reset) reset.addEventListener("click", resetClosures);

        renderRoadList();
        renderEmpty();
    }

    function locateNearestCity() {
        if (!navigator.geolocation) {
            toast("Geolocation is not available in this browser", "error");
            return;
        }
        const btn = $("#locateBtn");
        if (btn) { btn.disabled = true; btn.textContent = "Locating…"; }

        function done() {
            if (btn) { btn.disabled = false; btn.textContent = "Use my current location"; }
        }

        navigator.geolocation.getCurrentPosition(function (position) {
            done();
            const near = nearestLocation(position.coords.latitude, position.coords.longitude);
            if (!near) return;
            $("#source").value = near.name;
            toast("Nearest mapped city: " + near.name + " (" + Math.round(near.km) + " km away)", "success");
            refreshIfShown();
        }, function () {
            done();
            toast("Location unavailable — select a city manually", "error");
        }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
    }

    function renderEmpty() {
        const out = $("#routeOutput");
        out.dataset.hasResult = "0";
        out.innerHTML =
            '<div class="empty-state">' +
                '<div class="empty-icon">🗺️</div>' +
                "<h3>No route selected</h3>" +
                "<p>Select source and destination to calculate a route.</p>" +
            "</div>";
    }

    /* ---------------- Detour Lab (what-if road closures) ---------------- */

    function renderRoadList() {
        const host = $("#roadList");
        if (!host) return;

        host.innerHTML = EDGES.map(function (e) {
            const key = roadKey(e[0], e[1]);
            const closed = closedRoads.has(key);
            return '<button type="button" class="road-item' + (closed ? " closed" : "") +
                   '" data-road="' + esc(key) + '" aria-pressed="' + closed + '">' +
                       '<span class="road-dot"></span>' +
                       '<span class="road-name">' + esc(e[0]) + ' <span class="road-arrow">↔</span> ' + esc(e[1]) + "</span>" +
                       '<span class="road-len">' + e[2] + " km</span>" +
                       '<span class="road-state">' + (closed ? "Closed" : "Open") + "</span>" +
                   "</button>";
        }).join("");

        host.querySelectorAll("[data-road]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                const key = btn.getAttribute("data-road");
                if (closedRoads.has(key)) closedRoads.delete(key);
                else closedRoads.add(key);
                renderRoadList();
                refreshIfShown();
            });
        });

        updateClosureSummary();
    }

    function updateClosureSummary() {
        const chip = $("#closureCount");
        if (!chip) return;
        const n = closedRoads.size;
        chip.textContent = n === 0 ? "All roads open" : n + (n === 1 ? " road closed" : " roads closed");
        chip.classList.toggle("active", n > 0);
    }

    function resetClosures() {
        if (!closedRoads.size) { toast("All roads are already open", "info"); return; }
        closedRoads.clear();
        renderRoadList();
        refreshIfShown();
        toast("All roads reopened", "success");
    }

    /* Recompute the shown route after a closure change (without saving history) */
    function refreshIfShown() {
        const out = $("#routeOutput");
        if (!out || out.dataset.hasResult !== "1") return;
        const source = $("#source").value;
        const destination = $("#destination").value;
        if (!source || !destination || source === destination) return;
        evaluate(source, destination, false);
    }

    function findRoute() {
        const source = $("#source").value;
        const destination = $("#destination").value;

        if (!source || !destination) {
            toast("Please select both source and destination", "error");
            return;
        }
        if (source === destination) {
            toast("Source and destination must be different", "error");
            return;
        }

        evaluate(source, destination, true);
    }

    async function fetchRouteFromApi(source, destination, closedSet) {
        try {
            const closedRoadsArr = Array.from(closedSet);
            const res = await fetch(API_BASE + "/api/route", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ source, destination, closedRoads: closedRoadsArr })
            });
            if (!res.ok) return null;
            const data = await res.json();
            return data;
        } catch (e) {
            return null;
        }
    }

    async function evaluate(source, destination, save) {
        const normal = dijkstra(source, destination, null);
        const hasClosures = closedRoads.size > 0;
        let result = null;

        // Try backend first if closures or just always try
        const apiResult = await fetchRouteFromApi(source, destination, closedRoads);
        if (apiResult && apiResult.path) {
            result = {
                path: apiResult.path,
                distance: apiResult.distance,
                visited: apiResult.visited || [],
                hops: apiResult.hops !== undefined ? apiResult.hops : (apiResult.path.length - 1)
            };
        } else {
            result = dijkstra(source, destination, closedRoads);
        }

        $("#routeOutput").dataset.hasResult = "1";

        if (!result) {
            renderNoRoute(source, destination, normal, hasClosures);
            toast(hasClosures ? "No route survives these closures" : "No route found", "error");
            return;
        }

        renderResult(source, destination, result, normal, hasClosures);

        if (save) {
            toast("Shortest route: " + source + " → " + destination + " (" + result.distance + " km)", "success");
            saveHistory(source, destination, result, hasClosures);
        }
    }

    function renderNoRoute(source, destination, normal, hasClosures) {
        stopSimulation();
        currentView = null;
        selectedRoute = null;
        if (hasClosures && normal) {
            $("#routeOutput").innerHTML =
                '<div class="result-body">' +
                    '<div class="empty-state slim">' +
                        '<div class="empty-icon">🚧</div>' +
                        "<h3>No route with these closures</h3>" +
                        "<p>Your closed roads cut off every path from <strong>" + esc(source) +
                        "</strong> to <strong>" + esc(destination) + "</strong>. Reopen a road to restore the route.</p>" +
                        '<button type="button" class="btn btn-primary" data-reset>♻ Reopen all roads</button>' +
                    "</div>" +
                    '<div class="result-block">' +
                        "<h4>Original route <span class=\"muted\">(before closures)</span></h4>" +
                        buildMap(normal.path, closedRoads, null) +
                    "</div>" +
                "</div>";
            const rb = $("#routeOutput").querySelector("[data-reset]");
            if (rb) rb.addEventListener("click", resetClosures);
            return;
        }

        $("#routeOutput").innerHTML =
            '<div class="empty-state">' +
                '<div class="empty-icon">⛔</div>' +
                "<h3>No route found</h3>" +
                "<p>These locations are not connected in the graph.</p>" +
            "</div>";
    }

    function buildImpact(result, normal, hasClosures) {
        if (!hasClosures || !normal) return "";

        const deltaKm = result.distance - normal.distance;
        const deltaMin = tripMinutes(deltaKm);
        const samePath = normal.path.join(">") === result.path.join(">");
        const n = closedRoads.size;

        let note;
        if (samePath) {
            note = '<p class="compare-note ok">✔ This closure is off the shortest path — the best route is unchanged.</p>';
        } else if (deltaKm === 0) {
            note = '<p class="compare-note">A different route of the same length now avoids the closure.</p>';
        } else {
            note = '<p class="compare-note">Rerouted to avoid your closed road' + (n === 1 ? "" : "s") + ".</p>";
        }

        const impactCls = deltaKm > 0 ? "up" : deltaKm < 0 ? "down" : "same";
        const deltaLabel = (deltaKm > 0 ? "+" : "") + Math.round(deltaKm) + " km";

        return '<div class="result-block compare">' +
            "<h4>Detour impact <span class=\"muted\">(" + n + " road" + (n === 1 ? "" : "s") + " closed)</span></h4>" +
            '<div class="compare-grid">' +
                '<div class="compare-card">' +
                    "<span>Original</span>" +
                    "<strong>" + normal.distance + " km</strong>" +
                    "<em>" + formatTime(tripMinutes(normal.distance)) + "</em>" +
                "</div>" +
                '<div class="compare-card detour">' +
                    "<span>With closures</span>" +
                    "<strong>" + result.distance + " km</strong>" +
                    "<em>" + formatTime(tripMinutes(result.distance)) + "</em>" +
                "</div>" +
                '<div class="compare-card delta ' + impactCls + '">' +
                    "<span>Impact</span>" +
                    "<strong>" + deltaLabel + "</strong>" +
                    "<em>" + (Math.round(deltaMin) !== 0 ? (deltaMin > 0 ? "+" : "") + Math.round(deltaMin) + " min" : "no time change") + "</em>" +
                "</div>" +
            "</div>" +
            note +
        "</div>";
    }

    function renderResult(source, destination, result, normal, hasClosures) {
        stopSimulation();
        currentView = {
            source: source,
            destination: destination,
            result: result,
            normal: normal,
            hasClosures: hasClosures,
            alternatives: enumerateRoutes(source, destination, closedRoads, 3)
        };

        $("#routeOutput").innerHTML =
            '<div class="result-body">' +
                '<div id="routeDetails"></div>' +
                buildImpact(result, normal, hasClosures) +
                '<div class="result-block alternatives">' +
                    '<h4>Ranked alternatives <span class="muted">(simple paths near the optimum)</span></h4>' +
                    '<div id="alternativeList" class="alternative-list"></div>' +
                    '<p class="compare-note muted">Select an alternative to preview it on the map, in the simulator and in the cost estimate.</p>' +
                "</div>" +
                renderNetworkPulse() +
            "</div>";

        renderRouteDetails(result);
        renderAlternatives(currentView.alternatives, result);
    }

    function renderNetworkPulse() {
        const analysis = analyzeNetwork(closedRoads);
        const cities = analysis.articulation.length
            ? analysis.articulation.map(esc).join(", ")
            : "None";
        const roads = analysis.bridges.length
            ? analysis.bridges.map(function (k) { return k.split("|").map(esc).join(" ↔ "); }).join(", ")
            : "None";

        return '<div class="result-block network-pulse">' +
            "<h4>Network health <span class=\"muted\">(Tarjan low-link analysis)</span></h4>" +
            '<div class="pulse-grid">' +
                '<div class="pulse-item"><span>Connectivity</span><strong>' +
                    (analysis.connected ? "Connected" : analysis.components + " fragments") + "</strong></div>" +
                '<div class="pulse-item"><span>Critical cities</span><strong>' + analysis.articulation.length + "</strong>" +
                    "<em>" + cities + "</em></div>" +
                '<div class="pulse-item"><span>Critical roads</span><strong>' + analysis.bridges.length + "</strong>" +
                    "<em>" + roads + "</em></div>" +
                '<div class="pulse-item"><span>Network diameter</span><strong>' + analysis.diameter + " km</strong></div>" +
            "</div>" +
        "</div>";
    }

    function renderRouteDetails(route) {
        if (!currentView) return;
        stopSimulation();
        selectedRoute = route;

        const profile = getProfile();
        const minutes = tripMinutes(route.distance, profile);
        const cost = Math.round(route.distance * profile.costPerKm);
        const co2 = (route.distance * profile.co2PerKm).toFixed(1);
        const straight = haversine(LOCATIONS[currentView.source], LOCATIONS[currentView.destination]);
        const directness = Math.round((straight / route.distance) * 100);
        const ghost = currentView.hasClosures && currentView.normal ? currentView.normal.path : null;

        simulation.points = route.path.map(mapPoint);
        simulation.minutes = minutes;
        simulation.progress = 0;
        simulation.speed = 1;

        const chips = route.path.map(function (n, i) {
            const cls = (i === 0 || i === route.path.length - 1) ? "chip end" : "chip";
            return '<span class="' + cls + '">' + esc(n) + "</span>" +
                   (i < route.path.length - 1 ? '<span class="chip-arrow">→</span>' : "");
        }).join("");

        const trace = (route.visited || []).map(function (v, i) {
            const d = v.dist === Infinity ? "∞" : v.dist + " km";
            return '<li><span class="trace-order">' + (i + 1) + "</span>" +
                   "<strong>" + esc(v.node) + "</strong><code>" + d + "</code></li>";
        }).join("") || '<li class="muted">No Dijkstra trace for this alternative.</li>';

        const host = $("#routeDetails");
        if (!host) return;

        host.innerHTML =
            '<div class="result-block">' +
                '<div class="stat-row">' +
                    '<div class="mini-stat"><span>Distance</span><strong>' + route.distance + " km</strong></div>" +
                    '<div class="mini-stat"><span>Est. time</span><strong>' + formatTime(minutes) + "</strong></div>" +
                    '<div class="mini-stat"><span>Stops</span><strong>' + route.hops + "</strong></div>" +
                    '<div class="mini-stat"><span>Est. cost</span><strong>₹' + cost + "</strong></div>" +
                    '<div class="mini-stat"><span>CO₂</span><strong>' + co2 + " kg</strong></div>" +
                "</div>" +
                '<p class="profile-note muted">' + esc(profile.label) + " · " + esc(profile.note) +
                    " · ₹" + profile.costPerKm + "/km · " + profile.co2PerKm + " kg CO₂/km</p>" +
            "</div>" +

            '<div class="result-block">' +
                "<h4>Selected path " + (route === currentView.result
                    ? '<span class="muted">(shortest)</span>'
                    : '<span class="muted">(alternative)</span>') + "</h4>" +
                '<div class="path-chips">' + chips + "</div>" +
            "</div>" +

            '<div class="result-block">' +
                "<h4>Route map <span class=\"muted\">(directness " + directness + "% of " +
                    Math.round(straight) + " km straight line)</span></h4>" +
                buildMap(route.path, closedRoads, ghost, true) +
                '<div class="simulator">' +
                    '<div class="sim-controls">' +
                        '<button type="button" class="btn btn-outline btn-sm" id="simToggle">Play</button>' +
                        '<button type="button" class="btn btn-outline btn-sm" id="simReset">Reset</button>' +
                        '<label for="simSpeed">Speed</label>' +
                        '<select id="simSpeed" class="sim-speed">' +
                            '<option value="1">1x</option><option value="2">2x</option><option value="4">4x</option>' +
                        "</select>" +
                        '<span class="sim-eta muted" id="simEta">' + formatTime(minutes) + "</span>" +
                    "</div>" +
                    '<div class="sim-track"><span id="simProgress"></span></div>' +
                "</div>" +
            "</div>" +

            '<div class="result-block">' +
                "<h4>Algorithm trace <span class=\"muted\">(nodes settled by Dijkstra)</span></h4>" +
                '<ol class="trace">' + trace + "</ol>" +
            "</div>";

        const toggle = $("#simToggle");
        const resetBtn = $("#simReset");
        const speed = $("#simSpeed");
        if (toggle) toggle.addEventListener("click", toggleSimulation);
        if (resetBtn) resetBtn.addEventListener("click", resetSimulation);
        if (speed) speed.addEventListener("change", function () {
            simulation.speed = Number(speed.value) || 1;
        });
    }

    function renderAlternatives(list, active) {
        const host = $("#alternativeList");
        if (!host || !list.length) return;

        host.innerHTML = list.map(function (route, i) {
            const selected = route.path.join("|") === active.path.join("|");
            const overlap = i === 0 ? "Baseline route" : overlapPercent(route, list[0]) + "% shared with shortest";
            return '<button type="button" class="alt-item' + (selected ? " selected" : "") +
                    '" data-alt="' + i + '" aria-pressed="' + selected + '">' +
                        '<span class="alt-rank">' + (i + 1) + "</span>" +
                        '<span class="alt-info"><strong>' + esc(route.path.join(" → ")) + "</strong>" +
                            "<small>" + overlap + "</small></span>" +
                        '<span class="alt-distance">' + route.distance + " km<br><em>" +
                            formatTime(tripMinutes(route.distance)) + "</em></span>" +
                    "</button>";
        }).join("");

        host.querySelectorAll("[data-alt]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                const route = list[Number(btn.getAttribute("data-alt"))];
                if (!route) return;
                renderRouteDetails(route);
                renderAlternatives(list, route);
                const details = $("#routeDetails");
                if (details) details.scrollIntoView({ behavior: "smooth", block: "start" });
            });
        });
    }

    function stopSimulation() {
        if (simulation.frame !== null) cancelAnimationFrame(simulation.frame);
        simulation.frame = null;
        simulation.playing = false;
    }

    function updateVehicleProgress(value) {
        simulation.progress = Math.min(1, Math.max(0, value));
        const vehicle = document.getElementById("mapVehicle");
        const halo = document.getElementById("mapVehicleHalo");
        if (vehicle || halo) {
            const p = pointAlongPolyline(simulation.points, simulation.progress);
            if (vehicle) {
                vehicle.setAttribute("cx", p.x.toFixed(1));
                vehicle.setAttribute("cy", p.y.toFixed(1));
            }
            if (halo) {
                halo.setAttribute("cx", p.x.toFixed(1));
                halo.setAttribute("cy", p.y.toFixed(1));
            }
        }
        const bar = $("#simProgress");
        const eta = $("#simEta");
        if (bar) bar.style.width = (simulation.progress * 100).toFixed(1) + "%";
        if (eta) eta.textContent = simulation.progress >= 1
            ? "Arrived"
            : formatTime(simulation.minutes * (1 - simulation.progress));
    }

    function simulationTick(timestamp) {
        if (!simulation.playing) return;
        if (!simulation.lastTs) simulation.lastTs = timestamp;
        const elapsed = Math.min(timestamp - simulation.lastTs, 100);
        simulation.lastTs = timestamp;
        updateVehicleProgress(simulation.progress + (elapsed / 12000) * simulation.speed);
        if (simulation.progress >= 1) {
            stopSimulation();
            const toggle = $("#simToggle");
            if (toggle) toggle.textContent = "Replay";
            toast("Destination reached", "success");
            return;
        }
        simulation.frame = requestAnimationFrame(simulationTick);
    }

    function toggleSimulation() {
        if (simulation.progress >= 1) {
            updateVehicleProgress(0);
            const eta = $("#simEta");
            if (eta) eta.textContent = formatTime(simulation.minutes);
        }
        simulation.playing = !simulation.playing;
        const toggle = $("#simToggle");
        if (toggle) toggle.textContent = simulation.playing ? "Pause" : "Play";
        if (simulation.playing) {
            simulation.lastTs = 0;
            simulation.frame = requestAnimationFrame(simulationTick);
        } else if (simulation.frame !== null) {
            cancelAnimationFrame(simulation.frame);
            simulation.frame = null;
        }
    }

    function resetSimulation() {
        stopSimulation();
        updateVehicleProgress(0);
        const toggle = $("#simToggle");
        const eta = $("#simEta");
        if (toggle) toggle.textContent = "Play";
        if (eta) eta.textContent = formatTime(simulation.minutes);
    }

    /* ---------------- History ---------------- */

    function getHistory() {
        const list = readJSON(historyKey(), []);
        return Array.isArray(list) ? list : [];
    }

    function saveHistory(source, destination, result, detour) {
        const list = getHistory();
        list.unshift({
            id: Date.now(),
            source: source,
            destination: destination,
            path: result.path,
            distance: result.distance,
            minutes: Math.round(tripMinutes(result.distance)),
            hops: result.hops,
            algorithm: detour ? "Dijkstra · Detour" : "Dijkstra",
            at: Date.now()
        });
        writeJSON(historyKey(), list.slice(0, 50));
    }

    function initHistoryPage() {
        const table = $("#historyTable");
        if (!table) return;

        const owner = $("#historyOwner");
        if (owner) owner.textContent = currentDisplayName();

        $("#historySearch").addEventListener("input", renderHistory);
        $("#clearHistory").addEventListener("click", function () {
            if (!getHistory().length) { toast("History is already empty", "info"); return; }
            if (confirm("Delete all route history for " + currentDisplayName() + "?")) {
                writeJSON(historyKey(), []);
                renderHistory();
                toast("History cleared", "success");
            }
        });

        renderHistory();
    }

    function renderHistory() {
        const table = $("#historyTable");
        const empty = $("#historyEmpty");
        const query = ($("#historySearch").value || "").trim().toLowerCase();

        const list = getHistory().filter(function (h) {
            if (!query) return true;
            return (h.source + " " + h.destination + " " + h.path.join(" ")).toLowerCase().indexOf(query) !== -1;
        });

        $("#historyCount").textContent = list.length + (list.length === 1 ? " route" : " routes");
        empty.hidden = list.length > 0;

        table.innerHTML = list.map(function (h, i) {
            return "<tr>" +
                "<td>" + (i + 1) + "</td>" +
                "<td><strong>" + esc(h.source) + "</strong></td>" +
                "<td><strong>" + esc(h.destination) + "</strong></td>" +
                '<td class="route-cell">' + h.path.map(esc).join(" → ") + "</td>" +
                "<td>" + h.distance + " km</td>" +
                "<td>" + formatTime(h.minutes) + "</td>" +
                '<td><span class="badge">' + esc(h.algorithm) + "</span></td>" +
                '<td class="muted">' + formatDate(h.at) + "</td>" +
                '<td class="row-actions">' +
                    '<button class="btn-icon" data-del="' + h.id + '" title="Delete" aria-label="Delete entry">🗑</button>' +
                "</td>" +
            "</tr>";
        }).join("");

        table.querySelectorAll("[data-del]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                const id = Number(btn.getAttribute("data-del"));
                writeJSON(historyKey(), getHistory().filter(function (h) { return h.id !== id; }));
                renderHistory();
                toast("Entry deleted", "success");
            });
        });
    }

    /* ---------------- Dashboard ---------------- */

    function initDashboardPage() {
        const statRoutes = $("#statRoutes");
        if (!statRoutes) return;

        const list = getHistory();
        const owner = currentDisplayName();
        const recentOwner = $("#recentOwner");
        if (recentOwner) recentOwner.textContent = "· " + owner + " only";
        statRoutes.textContent = list.length;
        $("#statRoutesHint").textContent = list.length
            ? "Last: " + list[0].source + " → " + list[0].destination
            : "No searches yet for " + owner;
        $("#statNodes").textContent = Object.keys(LOCATIONS).length;
        $("#statEdges").textContent = EDGES.length;

        const recent = list.slice(0, 4);
        $("#recentList").innerHTML = recent.length
            ? recent.map(function (h) {
                  return '<a class="recent-item" href="route.html">' +
                      '<span class="recent-path"><strong>' + esc(h.source) + "</strong> → <strong>" + esc(h.destination) + "</strong></span>" +
                      '<span class="recent-meta">' + h.distance + " km · " + formatTime(h.minutes) + "</span>" +
                      '<span class="recent-date muted">' + formatDate(h.at) + "</span>" +
                  "</a>";
              }).join("")
            : '<div class="empty-state slim">' +
                  '<div class="empty-icon">🧭</div>' +
                  "<h3>No searches yet</h3>" +
                  "<p>Your recent routes will show up here.</p>" +
                   '<a href="route.html" class="btn btn-primary">Find a route</a>' +
               "</div>";

        renderDashboardNetwork();
    }

    function renderDashboardNetwork() {
        const host = $("#networkPanel");
        if (!host) return;

        const analysis = analyzeNetwork(null);
        const top = analysis.degreeRanking[0];
        const cities = analysis.articulation.length ? analysis.articulation.map(esc).join(", ") : "None";
        const roads = analysis.bridges.length
            ? analysis.bridges.map(function (k) { return k.split("|").map(esc).join(" ↔ "); }).join(", ")
            : "None";

        host.innerHTML =
            '<div class="pulse-grid">' +
                '<div class="pulse-item"><span>Status</span><strong>' +
                    (analysis.connected ? "Fully connected" : "Fragmented") + "</strong>" +
                    "<em>" + analysis.components + " component" + (analysis.components === 1 ? "" : "s") + "</em></div>" +
                '<div class="pulse-item"><span>Critical cities</span><strong>' + analysis.articulation.length + "</strong>" +
                    "<em>" + cities + "</em></div>" +
                '<div class="pulse-item"><span>Critical roads</span><strong>' + analysis.bridges.length + "</strong>" +
                    "<em>" + roads + "</em></div>" +
                '<div class="pulse-item"><span>Longest shortest path</span><strong>' + analysis.diameter + " km</strong>" +
                    "<em>Network diameter</em></div>" +
                '<div class="pulse-item"><span>Best-connected city</span><strong>' + esc(top.name) + "</strong>" +
                    "<em>" + top.degree + " direct roads</em></div>" +
            "</div>" +
            '<p class="compare-note muted">Critical cities and roads are found with Tarjan\'s DFS low-link algorithm. ' +
                "Losing any of them would split the network or isolate a city.</p>";
    }

    /* ---------------- Shared UI ---------------- */

    function initNav() {
        const toggle = $("#navToggle");
        const nav = $("#mainNav");
        if (!toggle || !nav) return;
        toggle.addEventListener("click", function () {
            const open = nav.classList.toggle("open");
            toggle.classList.toggle("active", open);
            toggle.setAttribute("aria-expanded", String(open));
        });
    }

    /* ---------------- Boot ---------------- */

    document.addEventListener("DOMContentLoaded", function () {
        migrateLegacyData();
        initNav();

        const page = document.body.dataset.page;
        const isAuthPage = !!$("#loginForm");

        if (isAuthPage) {
            initLogin();
            return;
        }

        if (!requireAuth()) return;

        if (page === "route") initRoutePage();
        if (page === "history") initHistoryPage();
        if (page === "dashboard") initDashboardPage();
    });
})();
