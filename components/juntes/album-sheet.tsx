import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, useWindowDimensions, View } from "react-native";
import { JuntePhoto } from "@/components/juntes/junte-photo";
import { Button, Empty, Sheet } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { fetchAlbum } from "@/lib/juntes/api";
import type { JunteMessage } from "@/lib/juntes/model";

const GAP = 4;

type Props = {
  visible: boolean;
  junteId: string;
  /** Fotos ya cargadas en el chat, incluidas las que se están enviando. */
  recent: JunteMessage[];
  onClose: () => void;
  onAdd: () => void;
  onOpenPhoto: (uri: string) => void;
};

export function AlbumSheet({ visible, junteId, recent, onClose, onAdd, onOpenPhoto }: Props) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const [stored, setStored] = useState<JunteMessage[] | null>(null);
  const size = Math.floor((width - 38 - GAP * 2) / 3);

  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    fetchAlbum(junteId).then((photos) => {
      if (!disposed) setStored(photos);
    }).catch(() => {
      if (!disposed) setStored((current) => current ?? []);
    });
    return () => {
      disposed = true;
    };
  }, [junteId, visible]);

  const recentIds = new Set(recent.map((photo) => photo.id));
  const photos = [...recent, ...(stored ?? []).filter((photo) => !recentIds.has(photo.id))].filter((photo) => !photo.deleted_at);
  return (
    <Sheet visible={visible} title={photos.length ? `Álbum · ${photos.length}` : "Álbum"} onClose={onClose}>
      <FlatList
        data={photos}
        numColumns={3}
        keyExtractor={(photo) => photo.id}
        style={{ flexShrink: 1 }}
        columnWrapperStyle={{ gap: GAP }}
        contentContainerStyle={{ gap: GAP, paddingBottom: 14 }}
        renderItem={({ item }) => <JuntePhoto message={item} width={size} height={size} radius={8} onOpen={onOpenPhoto} />}
        ListEmptyComponent={stored ? <Empty emoji="📸" title="El álbum está vacío" body="Las fotos que se envían en el chat aparecen aquí para todo el grupo." /> : <View style={{ padding: 40 }}><ActivityIndicator color={colors.primary} /></View>}
      />
      <Button icon="camera-outline" label="Subir una foto" onPress={onAdd} />
    </Sheet>
  );
}
