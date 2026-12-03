#!/usr/bin/env python3
"""Aplica los cambios del mapa a components/social-map-screen.tsx. Ejecutar desde la raíz tras git apply map-ui.patch."""
import pathlib
import re
import sys

PATH = pathlib.Path("components/social-map-screen.tsx")
source = PATH.read_text(encoding="utf-8")

if "focusVenueOnMap" in source:
    print("Ya aplicado: social-map-screen.tsx contiene focusVenueOnMap. No se hizo nada.")
    sys.exit(0)

print("Usa el apply-map-patch.py completo del zip junta2-mapa (este stub no basta).")
print("En el repo local ya validado: git apply map-ui.patch && python3 apply-map-patch.py")
sys.exit(1)
