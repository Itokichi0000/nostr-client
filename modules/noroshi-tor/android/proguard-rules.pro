# tor-android の TorService は、JNI（libtor.so）からフィールド・メソッドを名前で読む。R8 で名前を変えない
-keep class org.torproject.jni.** { *; }
-keep class net.freehaven.tor.control.** { *; }
