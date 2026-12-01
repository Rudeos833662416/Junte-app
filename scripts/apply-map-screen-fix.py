#!/usr/bin/env python3
from pathlib import Path
import re

p = Path("components/social-map-screen.tsx")
t = p.read_text()
if "spreadBrindisMarkers" in t and "computeAdminVenueHotZones" in t:
    print("OK: social-map-screen ya tiene el fix")
    raise SystemExit(0)

t = t.replace(
    'import { computeHotZoneCluster, fetchMapActivity, filterFriendBrindisMarkers, type FriendCheckinMarker } from "@/lib/friend-checkins";',
    'import { fetchMapActivity, filterFriendBrindisMarkers, type FriendCheckinMarker } from "@/lib/friend-checkins";\nimport { computeAdminVenueHotZones, spreadNearbyMarkers, HOT_ZONE_RADIUS_METERS, type HotZoneCluster } from "@/lib/map-hotspots";',
    1,
)
if "Fragment," not in t:
    t = t.replace(
        'import { useCallback, useEffect, useMemo, useRef, useState } from "react";',
        'import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";',
        1,
    )

old = (
"  const localHotZone = useMemo(() => {\n"
"    const points = [\n"
"      ...activeFriendMarkers.map((m) => ({ id: m.id, latitude: m.latitude, longitude: m.longitude })),\n"
"      ...(selfBrindisMarker\n"
"        ? [{ id: selfBrindisMarker.id, latitude: selfBrindisMarker.latitude, longitude: selfBrindisMarker.longitude }]\n"
"        : []),\n"
"    ];\n"
"    return computeHotZoneCluster(points);\n"
"  }, [activeFriendMarkers, selfBrindisMarker]);\n"
"  const displayHotZoneCount = localHotZone?.count ?? hotZoneCount;\n"
"  const displayHotZoneRadius = localHotZone?.radiusMeters ?? hotZoneRadius;\n"
"  const displayHotZoneCenter = localHotZone?.center ?? hotZoneCenter;\n"
"  const friendBrindisCount = activeFriendMarkers.length + (selfBrindisMarker ? 1 : 0);\n"
)
new = (
"  const brindisPoints = useMemo(() => {\n"
"    const points = activeFriendMarkers.map((m) => ({ id: m.id, latitude: m.latitude, longitude: m.longitude }));\n"
"    if (selfBrindisMarker) {\n"
"      points.push({ id: selfBrindisMarker.id, latitude: selfBrindisMarker.latitude, longitude: selfBrindisMarker.longitude });\n"
"    }\n"
"    return points;\n"
"  }, [activeFriendMarkers, selfBrindisMarker]);\n"
"\n"
"  const adminVenueAnchors = useMemo(() => {\n"
"    const byId = new Map<number, { id: number; name: string; latitude: number; longitude: number }>();\n"
"    for (const venue of venues) {\n"
"      if (Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)) {\n"
"        byId.set(venue.id, { id: venue.id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude });\n"
"      }\n"
"    }\n"
"    for (const venue of topVenues) {\n"
"      if (Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)) {\n"
"        byId.set(venue.id, { id: venue.id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude });\n"
"      }\n"
"    }\n"
"    return [...byId.values()];\n"
"  }, [topVenues, venues]);\n"
"\n"
"  const adminVenueHotZones = useMemo(\n"
"    () => computeAdminVenueHotZones(adminVenueAnchors, brindisPoints, HOT_ZONE_RADIUS_METERS, 3),\n"
"    [adminVenueAnchors, brindisPoints],\n"
"  );\n"
"\n"
"  const displayHotZones: HotZoneCluster[] = adminVenueHotZones.length ? adminVenueHotZones : [];\n"
"\n"
"  const spreadBrindisMarkers = useMemo(() => {\n"
"    const raw = [\n"
"      ...activeFriendMarkers,\n"
"      ...(selfBrindisMarker ? [selfBrindisMarker] : []),\n"
"    ];\n"
"    return spreadNearbyMarkers(raw);\n"
"  }, [activeFriendMarkers, selfBrindisMarker]);\n"
"\n"
"  const friendBrindisCount = activeFriendMarkers.length + (selfBrindisMarker ? 1 : 0);\n"
)
if old not in t:
    raise SystemExit("FAIL: bloque localHotZone no encontrado")
t = t.replace(old, new, 1)

old_circle = (
'{displayHotZoneCenter && displayHotZoneCount > 2 ? <><Circle center={displayHotZoneCenter} radius={displayHotZoneRadius} '
'fillColor="rgba(239, 68, 68, 0.18)" strokeColor="rgba(248, 113, 113, 0.82)" strokeWidth={2} zIndex={1} />'
'<Marker coordinate={displayHotZoneCenter} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false} zIndex={2}>'
'<View style={styles.hotZoneLabel}><Text style={styles.hotZoneLabelText}>{displayHotZoneCount} Brindis</Text></View></Marker></> : null}'
)
new_circle = (
'{displayHotZones.map((zone) => (\n'
'          <Fragment key={`hotzone-${zone.venueId ?? zone.memberIds.join("-")}`}>\n'
'            <Circle center={zone.center} radius={zone.radiusMeters} fillColor="rgba(239, 68, 68, 0.18)" strokeColor="rgba(248, 113, 113, 0.82)" strokeWidth={2} zIndex={1} />\n'
'            <Marker coordinate={zone.center} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false} zIndex={2}>\n'
'              <View style={styles.hotZoneLabel}>\n'
'                <Text style={styles.hotZoneLabelText}>{zone.count} Brindis{zone.venueName ? ` · ${zone.venueName}` : ""}</Text>\n'
'              </View>\n'
'            </Marker>\n'
'          </Fragment>\n'
'        ))}'
)
if old_circle not in t:
    raise SystemExit("FAIL: bloque circle no encontrado")
t = t.replace(old_circle, new_circle, 1)

start = t.find("{[selfBrindisMarker, ...activeFriendMarkers].filter(Boolean).map")
if start < 0:
    raise SystemExit("FAIL: markers brindis no encontrados")
end = t.find("        ))}", start)
if end < 0:
    raise SystemExit("FAIL: cierre markers")
end = end + len("        ))}")
new_markers = (
"{spreadBrindisMarkers.map((friend) => (\n"
"          <Marker\n"
"            key={`brindis-${friend.id}-${friend.userId}`}\n"
"            coordinate={{ latitude: friend.latitude, longitude: friend.longitude }}\n"
"            title={friend.name}\n"
"            description={`${friend.venueName} · brindis activo`}\n"
"            onPress={() =>\n"
"              handleFriendPress({\n"
"                id: friend.id,\n"
"                userId: friend.userId,\n"
"                name: friend.name,\n"
"                venueName: friend.venueName,\n"
"                latitude: friend.trueLatitude,\n"
"                longitude: friend.trueLongitude,\n"
"                createdAt: friend.createdAt,\n"
"              })\n"
"            }\n"
"            onSelect={() =>\n"
"              handleFriendPress({\n"
"                id: friend.id,\n"
"                userId: friend.userId,\n"
"                name: friend.name,\n"
"                venueName: friend.venueName,\n"
"                latitude: friend.trueLatitude,\n"
"                longitude: friend.trueLongitude,\n"
"                createdAt: friend.createdAt,\n"
"              })\n"
"            }\n"
"            tracksViewChanges={false}\n"
"            zIndex={20 + friend.spreadIndex}\n"
"            accessibilityLabel={`${friend.name}, brindis activo en ${friend.venueName}`}\n"
"          >\n"
'            <View style={styles.friendPin} pointerEvents="none">\n'
"              <BebeConmigoCan width={38} height={58} />\n"
"              <View style={styles.friendNameTag}>\n"
"                <Text numberOfLines={1} style={styles.friendNameTagText}>{friend.name}</Text>\n"
"              </View>\n"
"            </View>\n"
"          </Marker>\n"
"        ))}"
)
t = t[:start] + new_markers + t[end:]

t2, n = re.subn(r'\{isActive && coordinates \? <Marker key="my-active-checkin".*?</Marker> : null\}', '', t, count=1)
t = t2
print("self-marker removed:", n)

old_venue = (
"{visibleVenues.map((venue) => <Marker key={`venue-${venue.id}`} coordinate={{ latitude: venue.latitude, longitude: venue.longitude }} "
"onPress={() => handleVenuePress(venue)} onSelect={() => handleVenuePress(venue)} anchor={{ x: 0.5, y: 1 }} tracksViewChanges={trackVenueViews} "
"zIndex={10} accessibilityLabel={`Local ${venue.name}, ${VENUE_CATEGORY_LABELS[venue.category]}`}>"
'<View style={styles.pinHitbox}><View style={styles.pinWrap}><View style={[styles.venuePin, { backgroundColor: venueColor(venue.category) }]}>'
'<MaterialIcons name={venueCategoryIcon(venue.category)} size={18} color="#FFFFFF" /></View>'
'<View style={[styles.pinTail, { borderTopColor: venueColor(venue.category) }]} /></View></View></Marker>)}'
)
new_venue = (
"{visibleVenues.map((venue) => (\n"
"          <Marker\n"
"            key={`venue-${venue.id}`}\n"
"            coordinate={{ latitude: venue.latitude, longitude: venue.longitude }}\n"
"            title={venue.name}\n"
"            description={VENUE_CATEGORY_LABELS[venue.category]}\n"
"            onPress={() => handleVenuePress(venue)}\n"
"            onSelect={() => handleVenuePress(venue)}\n"
"            anchor={{ x: 0.5, y: 1 }}\n"
"            tracksViewChanges={trackVenueViews}\n"
"            zIndex={10}\n"
"            accessibilityLabel={`Local ${venue.name}, ${VENUE_CATEGORY_LABELS[venue.category]}`}\n"
"          >\n"
'            <View style={styles.pinHitbox} pointerEvents="none">\n'
"              <View style={styles.pinWrap}>\n"
"                <View style={[styles.venuePin, { backgroundColor: venueColor(venue.category) }]}>\n"
'                  <MaterialIcons name={venueCategoryIcon(venue.category)} size={18} color="#FFFFFF" />\n'
"                </View>\n"
"                <View style={[styles.pinTail, { borderTopColor: venueColor(venue.category) }]} />\n"
"              </View>\n"
"            </View>\n"
"          </Marker>\n"
"        ))}"
)
if old_venue not in t:
    raise SystemExit("FAIL: venue markers")
t = t.replace(old_venue, new_venue, 1)

old_top = (
"{topVenues.filter((venue) => !venues.some((item) => item.id === venue.id)).map((venue) => "
"<Marker key={`top-venue-${venue.id}`} coordinate={{ latitude: venue.latitude, longitude: venue.longitude }} "
'anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}><View style={styles.starMarker}>'
'<MaterialIcons name="star" size={34} color="#F4C542" /><Text style={styles.starMarkerRank}>{venue.admin_rank}</Text></View></Marker>)}'
)
new_top = (
"{topVenues.filter((venue) => !venues.some((item) => item.id === venue.id)).map((venue) => (\n"
"          <Marker\n"
"            key={`top-venue-${venue.id}`}\n"
"            coordinate={{ latitude: venue.latitude, longitude: venue.longitude }}\n"
"            title={venue.name}\n"
"            description={`Destacado #${venue.admin_rank}`}\n"
"            onPress={() => {\n"
"              const full = venues.find((item) => item.id === venue.id);\n"
"              if (full) handleVenuePress(full);\n"
"              else {\n"
"                setSelectedFriend(null);\n"
"                setSelectedVenue({\n"
"                  id: venue.id,\n"
"                  name: venue.name,\n"
'                  category: "other",\n'
"                  latitude: venue.latitude,\n"
"                  longitude: venue.longitude,\n"
"                  address: null,\n"
"                  city: null,\n"
"                  admin_photo_url: null,\n"
"                  rating: null,\n"
"                  opening_hours: null,\n"
'                  status: "open",\n'
"                  active_promotion: null,\n"
"                } as MapVenue);\n"
"              }\n"
"            }}\n"
"            onSelect={() => {\n"
"              const full = venues.find((item) => item.id === venue.id);\n"
"              if (full) handleVenuePress(full);\n"
"            }}\n"
"            anchor={{ x: 0.5, y: 0.5 }}\n"
"            tracksViewChanges={false}\n"
"            zIndex={12}\n"
"          >\n"
'            <View style={styles.starMarker} pointerEvents="none">\n'
'              <MaterialIcons name="star" size={34} color="#F4C542" />\n'
"              <Text style={styles.starMarkerRank}>{venue.admin_rank}</Text>\n"
"            </View>\n"
"          </Marker>\n"
"        ))}"
)
if old_top not in t:
    raise SystemExit("FAIL: top venues")
t = t.replace(old_top, new_top, 1)

if "friendNameTag:" not in t:
    t = t.replace(
        'friendPin: { width: 58, height: 66, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.55, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 8 },',
        'friendPin: { width: 58, height: 66, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.55, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 8 },\n  friendNameTag: { marginTop: 2, maxWidth: 72, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, backgroundColor: "rgba(3, 8, 18, 0.88)", borderWidth: 1, borderColor: "#FFFFFF22" },\n  friendNameTagText: { color: "#F7FBFF", fontSize: 10, fontWeight: "800", textAlign: "center" },',
        1,
    )

p.write_text(t)
print("OK social-map-screen parcheado")
print({
  "spread": t.count("spreadBrindisMarkers"),
  "admin": t.count("computeAdminVenueHotZones"),
  "titleFriend": t.count("title={friend.name}"),
  "titleVenue": t.count("title={venue.name}"),
  "dup": t.count("my-active-checkin"),
})
