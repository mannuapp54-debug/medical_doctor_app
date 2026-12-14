import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

type ImageSelectionOptions = {
  aspect?: [number, number];
  maxWidth?: number;
  maxHeight?: number;
};

export async function chooseCompressedImage({
  aspect = [1, 1],
  maxWidth = 640,
  maxHeight = 640,
}: ImageSelectionOptions = {}): Promise<{ uri: string; base64: string } | null> {
  const selection = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect,
    quality: 1,
  });
  if (selection.canceled) return null;

  const asset = selection.assets[0];
  if (!asset) throw new Error('Unable to prepare this photo. Please choose another image.');

  const context = ImageManipulator.manipulate(asset.uri, { maxWidth, maxHeight });
  const rendered = await context.renderAsync();
  const optimized = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.65,
    base64: true,
  });
  if (!optimized.base64) {
    throw new Error('Unable to prepare this photo. Please choose another image.');
  }
  if (optimized.base64.length > 5_592_408) {
    throw new Error('Photo is still too large after compression. Please choose a smaller image.');
  }

  return { uri: optimized.uri, base64: optimized.base64 };
}
