package com.litecast.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Serves podcast artwork to Android Auto, which only loads browse images from content:// URIs.
 * Downloads each image once into the cache. Only artwork that appears in the library is served,
 * so other apps can't use this to fetch arbitrary URLs.
 */
public class ArtworkProvider extends ContentProvider {

    static final String AUTHORITY = "com.litecast.app.artwork";

    static Uri uriFor(String artworkUrl) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendQueryParameter("url", artworkUrl).build();
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Nullable
    @Override
    public ParcelFileDescriptor openFile(@NonNull Uri uri, @NonNull String mode) throws FileNotFoundException {
        String url = uri.getQueryParameter("url");
        if (
            url == null || getContext() == null || !LibraryCatalog.isKnownArtwork(getContext(), url) || !url.startsWith("http")
        ) {
            throw new FileNotFoundException("Unknown artwork");
        }
        File dir = new File(getContext().getCacheDir(), "artwork");
        File file = new File(dir, hash(url));
        if (!file.exists()) download(url, dir, file);
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    private static void download(String url, File dir, File file) throws FileNotFoundException {
        // noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File partial = new File(dir, file.getName() + ".part");
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(15_000);
            connection.setInstanceFollowRedirects(true);
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(partial)) {
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            }
            if (!partial.renameTo(file)) throw new FileNotFoundException("Couldn't save artwork");
        } catch (FileNotFoundException e) {
            throw e;
        } catch (Exception e) {
            // noinspection ResultOfMethodCallIgnored
            partial.delete();
            throw new FileNotFoundException("Couldn't download artwork");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String hash(String url) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(url.getBytes());
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 16; i++) hex.append(String.format("%02x", digest[i]));
            return hex.toString();
        } catch (Exception e) {
            return Integer.toHexString(url.hashCode());
        }
    }

    @Nullable
    @Override
    public String getType(@NonNull Uri uri) {
        return "image/*";
    }

    @Nullable
    @Override
    public Cursor query(@NonNull Uri uri, @Nullable String[] p, @Nullable String s, @Nullable String[] a, @Nullable String o) {
        return null;
    }

    @Nullable
    @Override
    public Uri insert(@NonNull Uri uri, @Nullable ContentValues values) {
        return null;
    }

    @Override
    public int delete(@NonNull Uri uri, @Nullable String s, @Nullable String[] a) {
        return 0;
    }

    @Override
    public int update(@NonNull Uri uri, @Nullable ContentValues v, @Nullable String s, @Nullable String[] a) {
        return 0;
    }
}
