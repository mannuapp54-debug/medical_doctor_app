import { Image } from 'expo-image';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import type { Doctor } from '@/data/doctors';
import { resolveDoctorPhotoUrl } from '@/services/api';

type DoctorAvatarProps = {
  doctor: Pick<Doctor, 'avatar' | 'imageUrl'>;
  size?: number;
  style?: ViewStyle;
};

export function DoctorAvatar({ doctor, size = 66, style }: DoctorAvatarProps) {
  const imageUrl = resolveDoctorPhotoUrl(doctor.imageUrl);

  return (
    <View
      accessibilityLabel={`${imageUrl ? 'Photo' : 'Avatar'} of doctor`}
      style={[
        styles.container,
        { width: size, height: size, borderRadius: size * 0.24 },
        style,
      ]}>
      {imageUrl ? (
        <Image contentFit="cover" source={{ uri: imageUrl }} style={styles.image} />
      ) : (
        <Text style={{ fontSize: size * 0.56 }}>{doctor.avatar}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    backgroundColor: '#E7F1EF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
