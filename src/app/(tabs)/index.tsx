import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import {
  FlatList,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DoctorAvatar } from '@/components/doctor-avatar';
import { resolveDoctorPhotoUrl } from '@/services/api';
import type { HomeBanner } from '@/services/api';
import { useCatalog } from '@/store/catalog';

const colors = {
  background: '#F6FBFC',
  accent: '#087D73',
  accentLight: '#E4F3F0',
  text: '#1F2937',
  secondaryText: '#64738B',
  white: '#FFFFFF',
  border: '#E8DED8',
};

const specialtyCardWidth = 82;
const specialtyCardGap = 9;
const specialtyImageSize = 70;

const fallbackBannerSlides: HomeBanner[] = [
  {
    id: 'clinic-appointment',
    eyebrow: 'CLINIC APPOINTMENT',
    title: 'Care from 100+ trusted doctors',
    buttonText: 'Find a doctor',
    imageUrl: null,
    backgroundColor: '#087D73',
    sortOrder: 1,
    isActive: true,
  },
  {
    id: 'same-day-care',
    eyebrow: 'SAME-DAY CARE',
    title: 'Easy booking at Mannu Clinic',
    buttonText: 'Book now',
    imageUrl: null,
    backgroundColor: '#F97360',
    sortOrder: 2,
    isActive: true,
  },
  {
    id: 'clinic-support',
    eyebrow: '24/7 SUPPORT',
    title: 'Health help is always nearby',
    buttonText: 'View doctors',
    imageUrl: null,
    backgroundColor: '#5B67C8',
    sortOrder: 3,
    isActive: true,
  },
];

export default function HomeScreen() {
  const {
    doctors,
    specialties,
    loading: doctorsLoading,
    error: doctorsError,
    refreshDoctors,
    homeBanners,
    homeBannersLoading,
    homeBannersError,
  } = useCatalog();
  const { width } = useWindowDimensions();
  const phoneLayout = width < 600;
  const bannerRef = useRef<ScrollViewInstance>(null);
  const specialtySliderRef = useRef<ScrollViewInstance>(null);
  const specialtyOffset = useRef(0);
  const [activeBanner, setActiveBanner] = useState(0);
  const [bannerWidth, setBannerWidth] = useState(0);
  const [bannerAspectRatios, setBannerAspectRatios] = useState<Record<string, number>>({});
  const [specialtyViewportWidth, setSpecialtyViewportWidth] = useState(0);
  const bannerGap = 10;
  const bannerSlides =
    homeBanners.length > 0
      ? homeBanners
      : homeBannersLoading || homeBannersError
        ? fallbackBannerSlides
        : [];
  const bannerCount = bannerSlides.length;
  const currentBanner = Math.min(activeBanner, Math.max(0, bannerCount - 1));
  const latestDoctors = doctors.slice(0, 5);
  const openAllDoctors = () =>
    router.push({ pathname: '/(tabs)/explore', params: { specialty: '' } });
  const openAppointments = () => router.navigate('/(tabs)/appointments');
  const openProfile = () => router.navigate('/(tabs)/profile');
  const quickActions = [
    { id: 'book', label: 'Book appointment', icon: '▦', tint: '#DDF7F3', color: '#087D73', onPress: openAllDoctors },
    { id: 'doctors', label: 'Find doctors', icon: '✚', tint: '#E2F0FF', color: '#2476BD', onPress: openAllDoctors },
    { id: 'appointments', label: 'My bookings', icon: '◷', tint: '#FFE8EE', color: '#D75B76', onPress: openAppointments },
    { id: 'records', label: 'Health records', icon: '▤', tint: '#EFEBFF', color: '#705BC5', onPress: openProfile },
  ];

  const scrollSpecialties = (direction: -1 | 1) => {
    if (specialtyViewportWidth === 0) return;

    const contentWidth =
      specialties.length * specialtyCardWidth + (specialties.length - 1) * specialtyCardGap;
    const maxOffset = Math.max(0, contentWidth - specialtyViewportWidth);
    const nextOffset = Math.min(
      maxOffset,
      Math.max(0, specialtyOffset.current + direction * 180),
    );
    specialtyOffset.current = nextOffset;
    specialtySliderRef.current?.scrollTo({ x: nextOffset, animated: true });
  };

  useEffect(() => {
    if (bannerWidth === 0 || bannerCount < 2) return;

    const interval = setInterval(() => {
      const nextBanner = (currentBanner + 1) % bannerCount;
      bannerRef.current?.scrollTo({
        x: nextBanner * (bannerWidth + bannerGap),
        animated: true,
      });
      setActiveBanner(nextBanner);
    }, 4000);

    return () => clearInterval(interval);
  }, [bannerCount, bannerWidth, currentBanner]);

  const handleBannerScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (bannerWidth === 0 || bannerCount === 0) return;

    const offset = event.nativeEvent.contentOffset.x;
    const nextBanner = Math.round(offset / (bannerWidth + bannerGap));
    if (nextBanner >= 0 && nextBanner < bannerCount) {
      setActiveBanner(nextBanner);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        data={latestDoctors}
        initialNumToRender={8}
        keyExtractor={(doctor) => doctor.id}
        maxToRenderPerBatch={8}
        renderItem={({ item: doctor }) => (
          <View style={styles.doctorCard}>
            <View style={styles.doctorMain}>
              <DoctorAvatar doctor={doctor} size={62} />
              <View style={styles.doctorInfo}>
                <Text style={styles.doctorName}>{doctor.name}</Text>
                <Text numberOfLines={1} style={styles.doctorSpecialty}>
                  {doctor.qualification} · {doctor.specialty}
                </Text>
                <Text style={styles.doctorMeta}>
                  <Text style={styles.ratingStar}>★ </Text>
                  {doctor.rating} · {doctor.reviews.toLocaleString()} reviews
                </Text>
                <Text style={styles.doctorAvailability}>
                  ₹{doctor.fee} · {doctor.nextAvailable}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/doctor/[id]', params: { id: doctor.id } })}
                style={styles.bookNowButton}>
                <Text style={styles.bookNowText}>Book now</Text>
              </Pressable>
            </View>
          </View>
        )}
        ListHeaderComponent={
          <>
        <View style={styles.header}>
          <View style={styles.brand}>
            <View style={styles.brandMark}>
              <Text style={styles.brandHeart}>♡</Text>
              <Text style={styles.brandPlus}>+</Text>
            </View>
            <View style={styles.brandCopy}>
              <Text style={styles.clinicName}>Mannu Health Care</Text>
              <Text style={styles.brandTagline}>Your health, our priority</Text>
            </View>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View appointments"
              onPress={openAppointments}
              style={styles.notificationButton}>
              <View style={styles.bellIcon}>
                <View style={styles.bellDome} />
                <View style={styles.bellBase} />
                <View style={styles.bellClapper} />
              </View>
              <View style={styles.notificationDot} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open profile"
              onPress={openProfile}
              style={styles.profileButton}>
              <Text style={styles.profileText}>MH</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.searchRow}>
          <Pressable
            accessibilityRole="button"
            onPress={openAllDoctors}
            style={styles.searchBar}>
            <Text style={styles.searchIcon}>⌕</Text>
            <TextInput
              editable={false}
              placeholder="Search doctor or specialty..."
              placeholderTextColor={colors.secondaryText}
              style={styles.searchInput}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Filter doctors"
            onPress={openAllDoctors}
            style={styles.filterButton}>
            <View style={styles.filterGlyph}>
              <View style={styles.filterLine}><View style={styles.filterKnob} /></View>
              <View style={styles.filterLine}><View style={styles.filterKnob} /></View>
              <View style={styles.filterLine}><View style={styles.filterKnob} /></View>
            </View>
          </Pressable>
        </View>

        {bannerCount > 0 && <View style={styles.bannerSection}>
          <ScrollView
            ref={bannerRef}
            horizontal
            style={styles.bannerCarousel}
            onLayout={(event) => setBannerWidth(event.nativeEvent.layout.width)}
            decelerationRate="fast"
            snapToInterval={bannerWidth > 0 ? bannerWidth + bannerGap : undefined}
            snapToAlignment="start"
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={handleBannerScroll}
            contentContainerStyle={{ gap: bannerGap }}>
            {bannerSlides.map((slide) => {
              const imageUrl = resolveDoctorPhotoUrl(slide.imageUrl);
              const aspectRatio = bannerAspectRatios[slide.id] || 16 / 9;
              const slideHeight = bannerWidth > 0 ? bannerWidth / aspectRatio : undefined;
              return (
              <View
                key={slide.id}
                style={[
                  styles.heroCard,
                  {
                    width: bannerWidth > 0 ? bannerWidth : '100%',
                    height: slideHeight,
                    aspectRatio: slideHeight === undefined ? aspectRatio : undefined,
                    backgroundColor: slide.backgroundColor,
                  },
                ]}>
                {imageUrl && (
                  <>
                    <Image
                      contentFit="contain"
                      source={{ uri: imageUrl }}
                      style={StyleSheet.absoluteFill}
                      transition={200}
                      onLoad={(event) => {
                        const { width: imageWidth, height: imageHeight } = event.source;
                        if (imageWidth > 0 && imageHeight > 0) {
                          const nextAspectRatio = imageWidth / imageHeight;
                          setBannerAspectRatios((current) =>
                            current[slide.id] === nextAspectRatio
                              ? current
                              : { ...current, [slide.id]: nextAspectRatio },
                          );
                        }
                      }}
                    />
                  </>
                )}
                <View style={styles.heroCopy}>
                  {slide.eyebrow.trim() !== '' && (
                    <Text style={styles.heroLabel}>{slide.eyebrow}</Text>
                  )}
                  {slide.title.trim() !== '' && (
                    <Text style={styles.heroTitle}>{slide.title}</Text>
                  )}
                  {slide.buttonText.trim() !== '' && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={openAllDoctors}
                      style={styles.heroButton}>
                      <Text style={styles.heroButtonText}>{slide.buttonText}</Text>
                    </Pressable>
                  )}
                </View>
              </View>
              );
            })}
          </ScrollView>
          <View accessibilityLabel={`Banner ${currentBanner + 1} of ${bannerCount}`} style={styles.bannerDots}>
            {bannerSlides.map((slide, index) => (
              <View
                key={slide.id}
                style={[
                  styles.bannerDot,
                  currentBanner === index && styles.bannerDotActive,
                ]}
              />
            ))}
          </View>
        </View>}

        <View style={styles.quickActions}>
          {quickActions.map((action) => (
            <Pressable
              accessibilityRole="button"
              key={action.id}
              onPress={action.onPress}
              style={[styles.quickAction, { backgroundColor: action.tint }]}>
              <Text style={[styles.quickActionIcon, { color: action.color }]}>{action.icon}</Text>
              <Text style={styles.quickActionLabel}>{action.label}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Specialties</Text>
          <View style={styles.specialtyActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Scroll specialties left"
              onPress={() => scrollSpecialties(-1)}
              style={styles.sliderArrow}>
              <Text style={styles.sliderArrowText}>‹</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Scroll specialties right"
              onPress={() => scrollSpecialties(1)}
              style={styles.sliderArrow}>
              <Text style={styles.sliderArrowText}>›</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/specialties')}>
              <Text style={styles.seeAll}>View all</Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          ref={specialtySliderRef}
          horizontal
          onLayout={(event) => setSpecialtyViewportWidth(event.nativeEvent.layout.width)}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.specialtyRow, { gap: specialtyCardGap }]}
          onScroll={(event) => {
            specialtyOffset.current = event.nativeEvent.contentOffset.x;
          }}
          scrollEventThrottle={16}>
          {specialties.map((specialty) => {
            const imageUrl = resolveDoctorPhotoUrl(specialty.imageUrl);
            return (
              <Pressable
                key={specialty.id}
                accessibilityRole="button"
                onPress={() =>
                  router.push({
                    pathname: '/(tabs)/explore',
                    params: { specialty: specialty.doctorSpecialty },
                  })
                }
                style={styles.specialtyCard}>
                <View style={[styles.specialtyIcon, { backgroundColor: specialty.tint }]}>
                  {imageUrl ? (
                    <Image
                      contentFit="cover"
                      source={{ uri: imageUrl }}
                      style={styles.specialtyImage}
                    />
                  ) : (
                    <View style={styles.imagePlaceholder}>
                      <Text style={styles.imagePlaceholderText}>＋</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.specialtyName}>{specialty.name}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Latest doctors</Text>
          <Pressable accessibilityRole="button" onPress={openAllDoctors}>
            <Text style={styles.seeAll}>View all</Text>
          </Pressable>
        </View>

        {doctorsError && (
          <View style={styles.doctorLoadError}>
            <Text style={styles.doctorLoadErrorText}>{doctorsError}</Text>
            <Pressable onPress={() => void refreshDoctors()}>
              <Text style={styles.retryDoctors}>Try again</Text>
            </Pressable>
          </View>
        )}
          </>
        }
        ListEmptyComponent={
          doctorsLoading && !doctorsError ? (
            <Text style={styles.doctorEmptyText}>Loading doctors…</Text>
          ) : doctorsError ? undefined : (
            <Text style={styles.doctorEmptyText}>
              No doctors have been added to the clinic database yet.
            </Text>
          )
        }
        contentContainerStyle={[
          styles.scrollContent,
          phoneLayout && styles.phoneScrollContent,
        ]}
        windowSize={7}
        showsVerticalScrollIndicator={false}
        refreshing={doctorsLoading}
        onRefresh={() => void refreshDoctors()}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    width: '100%',
    maxWidth: 1040,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 96,
  },
  phoneScrollContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 104,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  brandMark: {
    width: 52,
    height: 52,
    borderRadius: 18,
    backgroundColor: '#E0F7F4',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  brandHeart: {
    color: colors.accent,
    fontSize: 42,
    lineHeight: 48,
    fontWeight: '700',
  },
  brandPlus: {
    position: 'absolute',
    color: colors.accent,
    backgroundColor: '#E0F7F4',
    borderRadius: 10,
    right: 3,
    bottom: 1,
    fontSize: 19,
    lineHeight: 20,
    fontWeight: '900',
  },
  brandCopy: {
    flexShrink: 1,
  },
  clinicName: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  brandTagline: {
    color: colors.secondaryText,
    fontSize: 11,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  notificationButton: {
    position: 'relative',
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#EDF2F3',
  },
  bellIcon: {
    width: 23,
    height: 25,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  bellDome: {
    width: 16,
    height: 17,
    borderWidth: 2,
    borderColor: '#24364B',
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  bellBase: {
    width: 22,
    height: 2,
    backgroundColor: '#24364B',
    marginTop: -1,
  },
  bellClapper: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#24364B',
    marginTop: 2,
  },
  notificationDot: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    right: 6,
    top: 6,
    backgroundColor: '#F04452',
  },
  profileButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#DDF3EF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '800',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchBar: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.white,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 17,
    shadowColor: '#284D5B',
    shadowOpacity: 0.07,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  searchIcon: {
    fontSize: 29,
    color: '#24364B',
    marginRight: 11,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
  },
  filterButton: {
    width: 50,
    height: 50,
    borderRadius: 16,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterGlyph: {
    width: 22,
    gap: 4,
  },
  filterLine: {
    height: 2,
    backgroundColor: '#FFFFFF',
    borderRadius: 1,
    justifyContent: 'center',
  },
  filterKnob: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.accent,
    marginLeft: 5,
  },
  bannerSection: {
    marginTop: 17,
  },
  bannerCarousel: {
    width: '100%',
  },
  heroCard: {
    borderRadius: 22,
    padding: 18,
    overflow: 'hidden',
  },
  heroCopy: {
    position: 'absolute',
    top: 18,
    left: 18,
    right: 18,
    zIndex: 1,
  },
  heroLabel: {
    color: '#D5F2ED',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  heroTitle: {
    color: colors.white,
    fontSize: 23,
    lineHeight: 31,
    fontWeight: '800',
    marginTop: 8,
  },
  heroButton: {
    alignSelf: 'flex-start',
    backgroundColor: colors.white,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 14,
  },
  heroButtonText: {
    color: colors.accent,
    fontWeight: '800',
  },
  bannerDots: {
    height: 18,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  bannerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#CDBFB7',
  },
  bannerDotActive: {
    width: 18,
    backgroundColor: colors.accent,
  },
  sectionHeader: {
    marginTop: 24,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
  },
  seeAll: {
    color: colors.accent,
    fontWeight: '800',
    fontSize: 12,
  },
  quickActions: {
    flexDirection: 'row',
    gap: 9,
    marginTop: 12,
  },
  quickAction: {
    flex: 1,
    minWidth: 0,
    minHeight: 96,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
    paddingVertical: 11,
  },
  quickActionIcon: {
    fontSize: 27,
    lineHeight: 32,
    fontWeight: '700',
  },
  quickActionLabel: {
    color: colors.text,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 5,
  },
  specialtyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sliderArrow: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentLight,
  },
  sliderArrowText: {
    color: colors.accent,
    fontSize: 22,
    lineHeight: 25,
    fontWeight: '700',
  },
  specialtyRow: {
    paddingVertical: 2,
  },
  specialtyCard: {
    width: specialtyCardWidth,
    alignItems: 'center',
  },
  specialtyIcon: {
    width: specialtyImageSize,
    height: specialtyImageSize,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EAF0F2',
  },
  specialtyImage: {
    width: '100%',
    height: '100%',
  },
  imagePlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imagePlaceholderText: {
    color: colors.accent,
    fontSize: 27,
    fontWeight: '400',
  },
  specialtyName: {
    color: colors.text,
    fontSize: 11,
    lineHeight: 14,
    textAlign: 'center',
    marginTop: 6,
  },
  doctorCard: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#EDF2F3',
    padding: 11,
    marginBottom: 10,
    shadowColor: '#284D5B',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  doctorMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  doctorInfo: {
    flex: 1,
    minWidth: 0,
  },
  doctorName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  doctorSpecialty: {
    color: colors.secondaryText,
    fontSize: 10,
    marginTop: 4,
  },
  doctorMeta: {
    color: colors.secondaryText,
    fontSize: 10,
    marginTop: 4,
  },
  ratingStar: {
    color: '#F4A900',
  },
  doctorAvailability: {
    color: colors.secondaryText,
    fontSize: 10,
    marginTop: 4,
  },
  bookNowButton: {
    minHeight: 40,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 13,
  },
  bookNowText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '800',
  },
  doctorLoadError: {
    backgroundColor: colors.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
  },
  doctorLoadErrorText: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 18,
  },
  retryDoctors: {
    color: colors.accent,
    fontWeight: '800',
    marginTop: 8,
  },
  doctorEmptyText: {
    color: colors.secondaryText,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
});
