import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const screen = readFileSync(resolve(root, "components/social-map-screen.tsx"), "utf8");
const icon = readFileSync(resolve(root, "components/brindis-map-marker-icon.tsx"), "utf8");
const avatar = readFileSync(resolve(root, "components/map-profile-avatar.tsx"), "utf8");

describe("mapa: toque único, zIndex y cámara", () => {
  it("cada marcador responde solo a onPress (sin onSelect duplicado ni callout nativo)", () => {
    expect(screen).not.toContain("onSelect=");
    expect(screen).not.toContain("title={venue.name}");
    expect(screen).not.toContain("title={friend.name}");
    expect(screen).toContain("onPress={() => handleVenueMarkerPress(venue)}");
    expect(screen).toContain("onPress={selectFriend}");
  });

  it("desactiva el centrado nativo para que la animación propia no compita", () => {
    expect(screen).toContain("moveOnMarkerPress={false}");
  });

  it("usa zIndex coherentes y sube el elemento seleccionado", () => {
    for (const name of ["Z_HOT_ZONE", "Z_VENUE", "Z_TOP_VENUE", "Z_BRINDIS", "Z_SELECTED"]) {
      expect(screen).toContain(`const ${name} =`);
    }
    expect(screen).toContain("selectedVenue?.id === venue.id ? Z_SELECTED + 20 : Z_VENUE");
    expect(screen).toContain("isSelected ? Z_SELECTED + 40 : Z_BRINDIS + friend.spreadIndex");
  });

  it("las capas decorativas no capturan toques", () => {
    expect(screen).toContain('pointerEvents="none" style={[styles.liveChip');
    expect(screen).toContain('pointerEvents="box-none" style={[styles.venuesError');
    expect(screen).toContain('pointerEvents="box-none" style={[styles.controls');
  });

  it("al tocar un local anima la cámara a sus coordenadas con espacio para la tarjeta", () => {
    expect(screen).toContain("const focusVenueOnMap = useCallback");
    expect(screen).toContain("VENUE_FOCUS_ZOOM");
    expect(screen).toContain("handleVenuePress(venue);\n    focusVenueOnMap(venue);");
  });

  it("no repinta los bitmaps de los marcadores por cambios de posición", () => {
    expect(screen).toContain("brindisIconSignature");
    expect(screen).not.toContain("}, [spreadBrindisMarkers]);");
    expect(screen).toContain("visibleVenuesSignature");
  });

  it("muestra la foto de perfil en la tarjeta del brindis (y de «Tú»)", () => {
    expect(screen).toContain("<MapProfileAvatar userId={selectedFriend.userId}");
    expect(avatar).toContain('contentFit="cover"');
    expect(avatar).toContain("profileInitials(name)");
  });

  it("el icono del brindis es nítido y su ancla coincide con la base de la lata", () => {
    expect(icon).toContain('resizeMethod="resize"');
    expect(icon).toContain("fadeDuration={0}");
    expect(icon).toContain("allowFontScaling={false}");
    expect(icon).toContain("export const BRINDIS_MARKER_ANCHOR");
    expect(screen).toContain("anchor={BRINDIS_MARKER_ANCHOR}");
  });
});
