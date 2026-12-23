import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, ViewStyle, TextStyle } from 'react-native';
import { THEME } from '../theme';
import { tapHaptic } from './SoundFeedback';

interface Props {
  label: string;
  onPress: () => void;
  color?: string;
  darkColor?: string;
  textColor?: string;
  style?: ViewStyle;
  textStyle?: TextStyle;
  disabled?: boolean;
  small?: boolean;
}

export function ArcadeButton({
  label,
  onPress,
  color = THEME.gold,
  darkColor = THEME.goldDark,
  textColor = THEME.ink,
  style,
  textStyle,
  disabled = false,
  small = false,
}: Props) {
  const [pressed, setPressed] = useState(false);

  return (
    <Pressable
      disabled={disabled}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => {
        tapHaptic('light');
        onPress();
      }}
      style={[
        styles.btn,
        small ? styles.btnSmall : styles.btnNormal,
        {
          backgroundColor: disabled ? '#CBD5E1' : color,
          borderColor: THEME.border,
          borderBottomColor: disabled ? '#94A3B8' : darkColor,
          transform: [{ translateY: pressed ? 2 : 0 }],
          borderBottomWidth: pressed ? 2 : small ? 4 : 5,
        },
        style,
      ]}
    >
      <Text
        style={[
          styles.label,
          small ? styles.labelSmall : styles.labelNormal,
          { color: disabled ? '#64748B' : textColor },
          textStyle,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    borderWidth: 2.5,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnNormal: {
    paddingVertical: 13,
    paddingHorizontal: 22,
  },
  btnSmall: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  label: {
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  labelNormal: {
    fontSize: 16,
  },
  labelSmall: {
    fontSize: 13,
  },
});
