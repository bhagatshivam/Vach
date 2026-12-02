# R8 / ProGuard rules for the release build (minifyEnabled true).
#
# What has to survive minification, and why:
#
#  1. Capacitor finds a plugin by reading its @CapacitorPlugin annotation at
#     run time, and calls a method from JavaScript by looking up its NAME among
#     the methods carrying @PluginMethod (PluginHandle / Plugin.java use
#     getDeclaredMethods + isAnnotationPresent). So the annotations, the
#     plugin classes, their no-arg constructors and the annotated methods must
#     keep their names. @ActivityCallback methods are found the same way
#     (they are private Kotlin functions: handleFolderPicked, handleFilesPicked).
#  2. Capacitor's own library already ships consumer rules for the above
#     (node_modules/@capacitor/android/capacitor/proguard-rules.pro). The rules
#     below repeat them for OUR plugins on purpose: if a Capacitor upgrade ever
#     changed its rules, the app's own bridge surface would still be pinned
#     here, and src/release/proguardRules.test.ts checks that this file names
#     every @PluginMethod in the Kotlin source.
#
# .github/scripts/verify-r8-keeps.sh then looks inside the built APK's dex and
# fails CI if any of those classes or methods is missing.

# Annotations are read reflectively; Signature/InnerClasses/EnclosingMethod
# keep generics and nested classes intact for the reflective lookups above.
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, Exceptions

# Our native plugins (registered in MainActivity, addressed from JS by the
# @CapacitorPlugin name: "LibraryFolder" and "SystemTheme").
-keep @com.getcapacitor.annotation.CapacitorPlugin class com.vach.reader.* {
    <init>();
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}

# Lifecycle overrides (load, handleOnDestroy, handleOnConfigurationChanged) are
# kept by Capacitor's own rule for every Plugin subclass. The launcher activity
# is named in the manifest (kept automatically) and registers the plugins by
# class literal, so nothing else is needed.

# Keep readable stack traces for crashes reported through the Play Console
# (the mapping file is uploaded with the app bundle by Play automatically
# when it is part of the .aab).
-keepattributes SourceFile, LineNumberTable
-renamesourcefileattribute SourceFile
