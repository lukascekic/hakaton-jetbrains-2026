// Right chip "?.": the call is skipped when user is null, so nothing crashes.
class User(val name: String)

fun findUser(id: Int): User? = if (id == 1) User("Ana") else null

fun main() {
    val user = findUser(2)
    println(user?.name)
}
