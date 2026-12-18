# GPS Route Finder

A web-based GPS Route Finder that uses **Dijkstra's Algorithm** to compute shortest paths between cities on a graph. Includes user authentication, interactive route visualization, a "Detour Lab" for simulating road closures, and route history tracking.

## Features
- **Authentication** - Sign up/login (stored in localStorage). Demo: `admin` / `1234`
- **Private per-user data** - Each account has its own route history and travel profile; legacy shared history is migrated to `admin`
- **Shortest Path** - Dijkstra's algorithm for optimal route calculation
- **Ranked Alternatives** - Top simple paths near the optimum, with shared-road comparison and click-to-preview
- **Network Health** - Tarjan low-link analysis finds critical cities, critical roads, connectivity and network diameter
- **Travel Profiles** - Car, EV, bus and cycle estimates for time, cost and CO₂
- **Journey Simulator** - Play/pause a vehicle marker along the route with speed control and countdown ETA
- **Nearest City Locate** - Uses browser geolocation and haversine distance to pick the closest mapped city
- **Detour Lab** - Simulate road closures and see rerouting impact
- **Route History** - Track past searches with timestamps
- **Dashboard** - Overview stats, network health and recent routes

## Tech Stack
- **Frontend**: HTML5, CSS3, Vanilla JavaScript (no frameworks)
- **Backend** (optional): Node.js + Express (API for routes/graph)
- **Algorithm**: Dijkstra's shortest path

## Project Structure
```
GPS-Route-Finder/
├── frontend/          # Static frontend (HTML/CSS/JS)
│   ├── index.html     # Login/Signup
│   ├── dashboard.html # Dashboard
│   ├── route.html     # Route finder + Detour Lab
│   ├── history.html   # Route history
│   ├── style.css      # Styles
│   └── script.js      # Logic (auth, Dijkstra, UI)
├── backend/           # Optional API server
│   ├── package.json
│   ├── server.js
│   ├── data/graph.json
│   ├── routes/route.js
│   └── utils/dijkstra.js
└── README.md
```

## Running the App

### Option 1: Frontend only (current)
Open `frontend/index.html` in a browser, or use a local server:
```bash
# Python
python -m http.server 8000
# or Node
npx serve frontend
```
Then visit `http://localhost:8000`

### Option 2: With Backend API
```bash
cd backend
npm install
npm start
```
API runs on `http://localhost:5000`. Frontend can call `POST /api/route` with `{source, destination, closedRoads}`.

## Graph Data
Current network (Karnataka region sample):
- Nodes: Bangalore, Chitradurga, Hassan, Kolar, Kunigal, Mandya, Mysore, Tumkur
- Edges with distances in km (see `frontend/script.js` or `backend/data/graph.json`)

## Demo Credentials
- Username: `admin`
- Password: `1234`

## License
MIT
