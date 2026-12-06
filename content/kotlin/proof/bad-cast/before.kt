// Enemy "bad cast": every animal is treated as a cat.
open class Animal
class Cat : Animal() { fun meow() = println("meow") }
class Dog : Animal()

fun speak(a: Animal) {
    (a as Cat).meow()
}

fun main() {
    speak(Cat())
    speak(Dog())
}
