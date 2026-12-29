import { Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { createMotion } from './motion-element';

/** React Native's own components with Motion's props. */
export const MotionView = createMotion(View);
/** A box that can go to the height or the width of its content: `animate={{ height: 'auto' }}`. */
export const MotionAutoView = createMotion(View, { measures: true });
export const MotionText = createMotion(Text);
export const MotionPressable = createMotion(Pressable);
/** its tag is what `:has(> img)` looks for */
export const MotionImage = Object.assign(createMotion(Image), { tag: 'img' });
export const MotionScrollView = createMotion(ScrollView);
export const MotionTextInput = createMotion(TextInput);
