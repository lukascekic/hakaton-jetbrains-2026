// Right chip ".use": closes the reader when the block ends, even on an exception.
import java.io.File
import java.io.IOException
import java.io.Reader

fun Reader.isOpen(): Boolean = try {
    ready()
    true
} catch (e: IOException) {
    false
}

fun tempFile(): File {
    val file = File.createTempFile("proof", ".txt")
    file.writeText("kotlin")
    file.deleteOnExit()
    return file
}

fun main() {
    val reader = tempFile().reader()
    val c = reader.use { it.read() }
    println("${c.toChar()} open=${reader.isOpen()}")
}
