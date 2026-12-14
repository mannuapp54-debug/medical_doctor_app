import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';
import { StyleSheet, Text, View } from 'react-native';

export default function AppTabs() {
  return (
    <Tabs>
      <TabSlot style={{ height: '100%' }} />
      <TabList>
        <View style={styles.tabList}>
          <TabTrigger name="home" href="/(tabs)/index">
            <View style={styles.tabItem}>
              <Text style={styles.tabIcon}>⌂</Text>
              <Text style={styles.tabText}>Home</Text>
            </View>
          </TabTrigger>
          <TabTrigger name="explore" href="/(tabs)/explore">
            <View style={styles.tabItem}>
              <Text style={styles.tabIcon}>✚</Text>
              <Text style={styles.tabText}>Doctors</Text>
            </View>
          </TabTrigger>
          <TabTrigger name="appointments" href="/(tabs)/appointments">
            <View style={styles.tabItem}>
              <Text style={styles.tabIcon}>▦</Text>
              <Text style={styles.tabText}>Appointments</Text>
            </View>
          </TabTrigger>
          <TabTrigger name="profile" href="/(tabs)/profile">
            <View style={styles.tabItem}>
              <Text style={styles.tabIcon}>◉</Text>
              <Text style={styles.tabText}>Profile</Text>
            </View>
          </TabTrigger>
        </View>
      </TabList>
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabList: {
    position: 'absolute',
    bottom: 10,
    left: 14,
    right: 14,
    height: 70,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8EFF0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    shadowColor: '#244B53',
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  tabItem: {
    minWidth: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabIcon: {
    color: '#087D73',
    fontSize: 20,
    lineHeight: 23,
  },
  tabText: {
    color: '#087D73',
    fontSize: 12,
    fontWeight: '700',
  },
});
