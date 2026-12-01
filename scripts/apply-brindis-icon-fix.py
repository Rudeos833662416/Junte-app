#!/usr/bin/env python3
"""Wire BrindisMapMarkerIcon + tracksViewChanges into social-map-screen.tsx"""
from pathlib import Path

p = Path("components/social-map-screen.tsx")
t = p.read_text()
if "BrindisMapMarkerIcon" in t and "trackBrindisViews" in t:
    print("OK: icon wiring ya aplicado")
    raise SystemExit(0)

if "BrindisMapMarkerIcon" not in t:
    t = t.replace(
        'import { BebeConmigoCan } from "@/components/bebe-conmigo-can";',
        'import { BebeConmigoCan } from "@/components/bebe-conmigo-can";\nimport { BrindisMapMarkerIcon } from "@/components/brindis-map-marker-icon";',
        1,
    )

if "trackBrindisViews" not in t:
    t = t.replace(
        "  const [trackVenueViews, setTrackVenueViews] = useState(true);",
        "  const [trackVenueViews, setTrackVenueViews] = useState(true);\n  const [trackBrindisViews, setTrackBrindisViews] = useState(true);\n  const brindisBitmapReadyCountRef = useRef(0);",
        1,
    )

old_spread = """  const spreadBrindisMarkers = useMemo(() => {
    const raw = [
      ...activeFriendMarkers,
      ...(selfBrindisMarker ? [selfBrindisMarker] : []),
    ];
    return spreadNearbyMarkers(raw);
  }, [activeFriendMarkers, selfBrindisMarker]);
"""

new_spread = """  const spreadBrindisMarkers = useMemo(() => {
    // Un marcador visible por userId (el propio Brindis tiene prioridad).
    const byUser = new Map<string, FriendCheckinMarker>();
    for (const marker of activeFriendMarkers) {
      byUser.set(marker.userId, marker);
    }
    if (selfBrindisMarker) {
      byUser.set(selfBrindisMarker.userId, selfBrindisMarker);
    }
    return spreadNearbyMarkers([...byUser.values()]);
  }, [activeFriendMarkers, selfBrindisMarker]);

  // Android Marker: trackear hasta que las latas pinten bitmap (fallback 1.6s).
  useEffect(() => {
    brindisBitmapReadyCountRef.current = 0;
    setTrackBrindisViews(true);
    const timer = setTimeout(() => setTrackBrindisViews(false), 1600);
    return () => clearTimeout(timer);
  }, [spreadBrindisMarkers]);

  const onBrindisBitmapReady = useCallback(() => {
    brindisBitmapReadyCountRef.current += 1;
    if (brindisBitmapReadyCountRef.current >= Math.max(1, spreadBrindisMarkers.length)) {
      setTimeout(() => setTrackBrindisViews(false), 80);
    }
  }, [spreadBrindisMarkers.length]);
"""

if old_spread not in t:
    raise SystemExit("FAIL: bloque spreadBrindisMarkers no encontrado")
t = t.replace(old_spread, new_spread, 1)

old_markers = """{spreadBrindisMarkers.map((friend) => (
          <Marker
            key={`brindis-${friend.id}-${friend.userId}`}
            coordinate={{ latitude: friend.latitude, longitude: friend.longitude }}
            title={friend.name}
            description={`${friend.venueName} · brindis activo`}
            onPress={() =>
              handleFriendPress({
                id: friend.id,
                userId: friend.userId,
                name: friend.name,
                venueName: friend.venueName,
                latitude: friend.trueLatitude,
                longitude: friend.trueLongitude,
                createdAt: friend.createdAt,
              })
            }
            onSelect={() =>
              handleFriendPress({
                id: friend.id,
                userId: friend.userId,
                name: friend.name,
                venueName: friend.venueName,
                latitude: friend.trueLatitude,
                longitude: friend.trueLongitude,
                createdAt: friend.createdAt,
              })
            }
            tracksViewChanges={false}
            zIndex={20 + friend.spreadIndex}
            accessibilityLabel={`${friend.name}, brindis activo en ${friend.venueName}`}
          >
            <View style={styles.friendPin} pointerEvents="none">
              <BebeConmigoCan width={38} height={58} />
              <View style={styles.friendNameTag}>
                <Text numberOfLines={1} style={styles.friendNameTagText}>{friend.name}</Text>
              </View>
            </View>
          </Marker>
        ))}"""

new_markers = """{spreadBrindisMarkers.map((friend) => (
          <Marker
            key={`brindis-${friend.userId}`}
            coordinate={{ latitude: friend.latitude, longitude: friend.longitude }}
            title={friend.name}
            description={`${friend.venueName} · brindis activo`}
            onPress={() =>
              handleFriendPress({
                id: friend.id,
                userId: friend.userId,
                name: friend.name,
                venueName: friend.venueName,
                latitude: friend.trueLatitude,
                longitude: friend.trueLongitude,
                createdAt: friend.createdAt,
              })
            }
            onSelect={() =>
              handleFriendPress({
                id: friend.id,
                userId: friend.userId,
                name: friend.name,
                venueName: friend.venueName,
                latitude: friend.trueLatitude,
                longitude: friend.trueLongitude,
                createdAt: friend.createdAt,
              })
            }
            tracksViewChanges={trackBrindisViews}
            zIndex={40 + friend.spreadIndex}
            anchor={{ x: 0.5, y: 0.72 }}
            accessibilityLabel={`${friend.name}, brindis activo en ${friend.venueName}`}
          >
            <BrindisMapMarkerIcon name={friend.name} onBitmapReady={onBrindisBitmapReady} />
          </Marker>
        ))}"""

if old_markers not in t:
    raise SystemExit("FAIL: bloque Marker brindis no encontrado")
t = t.replace(old_markers, new_markers, 1)
p.write_text(t)
print("OK icon wiring aplicado", {
  "icon": t.count("BrindisMapMarkerIcon"),
  "tracks": t.count("trackBrindisViews"),
})
